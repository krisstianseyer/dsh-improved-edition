/**
 * Reconnect-safe organization feed. Organization state is small enough to
 * republish whole after any durable change, so every generation is a baseline
 * followed by complete snapshots; consumers replace their state per frame.
 */

import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { DomainChanged } from '@deepseek-ai/dsh-storage-domain'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { FolderId, OrganizationSnapshot, ProjectId } from '../types.ts'
import type { OrganizationStore } from './store.ts'

/**
 * Project the durable organization store into wire values.
 * @param store - authoritative organization store.
 * @returns detached snapshot for Remote consumers.
 */
export function organizationSnapshot(store: OrganizationStore): OrganizationSnapshot {
  const data = store.snapshot()
  return {
    projects: data.projects.map(({ id, record }) => ({
      projectId: brandString<ProjectId>(id),
      ...(record.parentId === undefined ? {} : { parentId: brandString<ProjectId>(record.parentId) }),
      title: record.title,
      ...(record.glyph === undefined ? {} : { glyph: record.glyph }),
      ...(record.color === undefined ? {} : { color: record.color }),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    })),
    folders: data.folders.map(({ id, record }) => ({
      folderId: brandString<FolderId>(id),
      workspaceId: brandString<WorkspaceId>(record.workspaceId),
      ...(record.parentId === undefined ? {} : { parentId: brandString<FolderId>(record.parentId) }),
      title: record.title,
      ...(record.glyph === undefined ? {} : { glyph: record.glyph }),
      ...(record.color === undefined ? {} : { color: record.color }),
      sessionIds: record.sessionIds.map(id => brandString<SessionId>(id)),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    })),
    workspaceMeta: data.workspaceMeta.map(({ id, record }) => ({
      workspaceId: brandString<WorkspaceId>(id),
      ...(record.projectId === undefined ? {} : { projectId: brandString<ProjectId>(record.projectId) }),
      ...(record.glyph === undefined ? {} : { glyph: record.glyph }),
      ...(record.color === undefined ? {} : { color: record.color }),
    })),
    sessionMeta: data.sessionMeta.map(({ id, record }) => ({
      sessionId: brandString<SessionId>(id),
      ...(record.title === undefined ? {} : { title: record.title }),
      ...(record.glyph === undefined ? {} : { glyph: record.glyph }),
      ...(record.color === undefined ? {} : { color: record.color }),
    })),
  }
}

/** Owns organization observation and active follow generations. */
export class OrganizationFeed {
  private readonly followers = new Set<OrganizationFollower>()
  private scheduled = false

  /**
   * @param ctx - Host context carrying `domain/changed`.
   * @param store - authoritative organization store.
   */
  constructor(
    ctx: Context,
    private readonly store: OrganizationStore,
  ) {
    ctx.on('domain/changed', (change: DomainChanged) => {
      if (change.domain === 'organization') this.schedule()
    })
    ctx.effect(() => () => {
      for (const follower of this.followers) follower.close()
      this.followers.clear()
    }, 'workspace-controller.organizationFeed')
  }

  /** Read the complete current projection synchronously. */
  baseline(): OrganizationSnapshot {
    return organizationSnapshot(this.store)
  }

  /**
   * Open one generation beginning with the complete snapshot.
   * @param signal - generation cancellation.
   * @returns complete snapshots in commit order.
   */
  async *follow(signal: AbortSignal): AsyncIterable<OrganizationSnapshot> {
    signal.throwIfAborted()
    const follower = new OrganizationFollower()
    this.followers.add(follower)
    try {
      yield this.baseline()
      yield* follower.read(signal)
    } finally {
      this.followers.delete(follower)
      follower.close()
    }
  }

  private schedule(): void {
    if (this.scheduled) return
    this.scheduled = true
    queueMicrotask(() => {
      this.scheduled = false
      const value = this.baseline()
      for (const follower of this.followers) follower.push(value)
    })
  }
}

class OrganizationFollower {
  private readonly frames: OrganizationSnapshot[] = []
  private waiting: (() => void) | undefined
  private closed = false

  push(value: OrganizationSnapshot): void {
    if (this.closed) return
    this.frames.push(value)
    this.waiting?.()
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.waiting?.()
  }

  async *read(signal: AbortSignal): AsyncIterable<OrganizationSnapshot> {
    while (!this.closed && !signal.aborted) {
      const frame = this.frames.shift()
      if (frame !== undefined) {
        yield frame
        continue
      }
      await this.wait(signal)
    }
  }

  private wait(signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const finish = (): void => {
        signal.removeEventListener('abort', finish)
        if (this.waiting === finish) this.waiting = undefined
        resolve()
      }
      this.waiting = finish
      signal.addEventListener('abort', finish, { once: true })
      if (signal.aborted || this.closed || this.frames.length > 0) finish()
    })
  }
}
