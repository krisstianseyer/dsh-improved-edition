/**
 * Authoritative organization state over the Workspace registry: Projects,
 * per-Workspace Session folders, and glyph metadata. Every mutation queues on
 * one tail so read-modify-write sequences cannot interleave; records are
 * replaced, never mutated in place.
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { organizationDomain } from './spec.ts'
import type {
  FolderRecord,
  OrganizableKind,
  OrganizationGlobalState,
  ProjectRecord,
  SessionOrganizationMeta,
  WorkspaceOrganizationMeta,
} from './types.ts'

/** Stable failure categories for organization mutations. */
export type OrganizationErrorCode =
  | 'unknown-project'
  | 'unknown-folder'
  | 'unknown-parent'
  | 'cycle'
  | 'wrong-workspace'
  | 'empty-title'

/** Typed organization mutation failure; the controller maps it to a Remote error. */
export class OrganizationStoreError extends Error {
  override readonly name = 'OrganizationStoreError'

  /**
   * @param code - stable category.
   * @param message - human-readable detail.
   */
  constructor(readonly code: OrganizationErrorCode, message: string) {
    super(message)
  }
}

/** One Project with its stable id. */
export interface ProjectEntity {
  readonly id: string
  readonly record: ProjectRecord
}

/** One folder with its stable id. */
export interface FolderEntity {
  readonly id: string
  readonly record: FolderRecord
}

/** Complete organization state for projections and feeds. */
export interface OrganizationData {
  readonly projects: readonly ProjectEntity[]
  readonly folders: readonly FolderEntity[]
  readonly workspaceMeta: readonly { readonly id: string; readonly record: WorkspaceOrganizationMeta }[]
  readonly sessionMeta: readonly { readonly id: string; readonly record: SessionOrganizationMeta }[]
}

/** Glyph patch; an absent field keeps the current value, `null` clears it. */
export interface GlyphPatch {
  readonly glyph?: string | null
  readonly color?: string | null
}

const now = (): string => new Date().toISOString()

function orderedIds(ids: readonly string[], present: readonly string[]): string[] {
  const known = new Set(present)
  const seen = new Set<string>()
  const ordered: string[] = []
  for (const id of ids) {
    if (!known.has(id) || seen.has(id)) continue
    seen.add(id)
    ordered.push(id)
  }
  for (const id of present) {
    if (!seen.has(id)) ordered.push(id)
  }
  return ordered
}

/**
 * Durable organization store. Open once per Host; `close()` is owned by the
 * caller's effect.
 */
export class OrganizationStore {
  private tail: Promise<void> = Promise.resolve()

  private constructor(private readonly domain: Domain<typeof organizationDomain>) {}

  /**
   * Open the durable domain.
   * @param ctx - Host context carrying the storage domain facility.
   * @returns the opened store; the caller owns its close effect.
   */
  static async open(ctx: Context): Promise<OrganizationStore> {
    const domain = await ctx.storageDomain.open(organizationDomain)
    return new OrganizationStore(domain)
  }

  /** Close the durable domain. */
  close(): Promise<void> {
    return this.domain.close()
  }

  private table<K extends 'projects' | 'folders' | 'workspace_meta' | 'session_meta'>(name: K) {
    return this.domain.table(name)
  }

  private global(): OrganizationGlobalState {
    return this.domain.global.get()
  }

  /** Read the complete organization state in display order. */
  snapshot(): OrganizationData {
    const projectIds = [...this.table('projects').keys()]
    const folderIds = [...this.table('folders').keys()]
    const state = this.global()
    const projects = orderedIds(state.projectIds, projectIds).flatMap((id) => {
      const record = this.table('projects').get(id)
      return record === undefined ? [] : [{ id, record }]
    })
    const folders = orderedIds(state.folderIds, folderIds).flatMap((id) => {
      const record = this.table('folders').get(id)
      return record === undefined ? [] : [{ id, record }]
    })
    const workspaceMeta = [...this.table('workspace_meta').entries()]
      .map(([id, record]) => ({ id, record }))
    const sessionMeta = [...this.table('session_meta').entries()]
      .map(([id, record]) => ({ id, record }))
    return { projects, folders, workspaceMeta, sessionMeta }
  }

  /**
   * Create one Project.
   * @param title - display title.
   * @param parentId - optional parent Project.
   * @param beforeId - optional order anchor.
   * @returns the created Project id.
   */
  createProject(title: string, parentId?: string, beforeId?: string): Promise<string> {
    return this.enqueue(async () => {
      const trimmed = this.requireTitle(title)
      if (parentId !== undefined) this.requireProject(parentId)
      const id = randomUUID()
      const at = now()
      await this.table('projects').put(id, {
        title: trimmed,
        ...(parentId === undefined ? {} : { parentId }),
        createdAt: at,
        updatedAt: at,
      })
      await this.writeProjectOrder(this.insertBefore(this.global().projectIds, id, beforeId))
      return id
    })
  }

  /**
   * Rename one Project.
   * @param id - Project to rename.
   * @param title - non-blank display title.
   */
  renameProject(id: string, title: string): Promise<void> {
    return this.enqueue(async () => {
      const record = this.requireProject(id)
      await this.table('projects').put(id, { ...record, title: this.requireTitle(title), updatedAt: now() })
    })
  }

  /**
   * Reparent or reorder one Project.
   * @param id - Project to move.
   * @param parentId - new parent, or undefined for a root Project.
   * @param beforeId - order anchor; omitted appends.
   */
  moveProject(id: string, parentId?: string, beforeId?: string): Promise<void> {
    return this.enqueue(async () => {
      const record = this.requireProject(id)
      if (parentId !== undefined) {
        this.requireProject(parentId)
        this.requireNotDescendant(id, parentId)
      }
      await this.table('projects').put(id, {
        title: record.title,
        ...(record.glyph === undefined ? {} : { glyph: record.glyph }),
        ...(record.color === undefined ? {} : { color: record.color }),
        createdAt: record.createdAt,
        updatedAt: now(),
        ...(parentId === undefined ? {} : { parentId }),
      })
      await this.writeProjectOrder(this.insertBefore(this.global().projectIds, id, beforeId))
    })
  }

  /**
   * Delete one Project and its descendant Projects. Workspaces grouped by the
   * deleted Projects become ungrouped; sessions and Workspace registrations are
   * not touched here.
   * @param id - Project to delete.
   * @returns deleted Project ids.
   */
  deleteProject(id: string): Promise<readonly string[]> {
    return this.enqueue(async () => {
      this.requireProject(id)
      const data = this.snapshot()
      const doomed = new Set(this.descendants(id, data.projects, project => project.record.parentId))
      await this.table('projects').deleteMany([...doomed])
      for (const entry of data.workspaceMeta) {
        if (entry.record.projectId !== undefined && doomed.has(entry.record.projectId)) {
          const { glyph, color } = entry.record
          if (glyph === undefined && color === undefined) await this.table('workspace_meta').delete(entry.id)
          else {
            await this.table('workspace_meta').put(entry.id, {
              ...(glyph === undefined ? {} : { glyph }),
              ...(color === undefined ? {} : { color }),
            })
          }
        }
      }
      const state = this.global()
      await this.writeProjectOrder(state.projectIds.filter(candidate => !doomed.has(candidate)))
      return [...doomed]
    })
  }

  /**
   * Assign or ungroup one Workspace.
   * @param workspaceId - Workspace to move.
   * @param projectId - target Project, or undefined to ungroup.
   */
  assignWorkspace(workspaceId: string, projectId?: string): Promise<void> {
    return this.enqueue(async () => {
      if (projectId !== undefined) this.requireProject(projectId)
      const current = this.table('workspace_meta').get(workspaceId) ?? {}
      await this.table('workspace_meta').put(workspaceId, {
        ...current,
        ...(projectId === undefined ? { projectId: undefined } : { projectId }),
      })
    })
  }

  /**
   * Create one folder inside a Workspace.
   * @param workspaceId - owning Workspace.
   * @param title - display title.
   * @param parentId - optional parent folder in the same Workspace.
   * @param beforeId - optional order anchor.
   * @returns the created folder id.
   */
  createFolder(workspaceId: string, title: string, parentId?: string, beforeId?: string): Promise<string> {
    return this.enqueue(async () => {
      const trimmed = this.requireTitle(title)
      if (parentId !== undefined) {
        const parent = this.requireFolder(parentId)
        if (parent.workspaceId !== workspaceId) {
          throw new OrganizationStoreError('wrong-workspace', `folder '${parentId}' belongs to another Workspace`)
        }
      }
      const id = randomUUID()
      const at = now()
      await this.table('folders').put(id, {
        workspaceId,
        title: trimmed,
        ...(parentId === undefined ? {} : { parentId }),
        sessionIds: [],
        createdAt: at,
        updatedAt: at,
      })
      await this.writeFolderOrder(this.insertBefore(this.global().folderIds, id, beforeId))
      return id
    })
  }

  /**
   * Rename one folder.
   * @param id - folder to rename.
   * @param title - non-blank display title.
   */
  renameFolder(id: string, title: string): Promise<void> {
    return this.enqueue(async () => {
      const record = this.requireFolder(id)
      await this.table('folders').put(id, { ...record, title: this.requireTitle(title), updatedAt: now() })
    })
  }

  /**
   * Reparent or reorder one folder; the Workspace stays fixed.
   * @param id - folder to move.
   * @param parentId - new parent folder, or undefined for a root folder.
   * @param beforeId - order anchor; omitted appends.
   */
  moveFolder(id: string, parentId?: string, beforeId?: string): Promise<void> {
    return this.enqueue(async () => {
      const record = this.requireFolder(id)
      if (parentId !== undefined) {
        const parent = this.requireFolder(parentId)
        if (parent.workspaceId !== record.workspaceId) {
          throw new OrganizationStoreError('wrong-workspace', 'folders cannot move across Workspaces')
        }
        this.requireNotDescendant(id, parentId, 'folder')
      }
      await this.table('folders').put(id, {
        workspaceId: record.workspaceId,
        title: record.title,
        ...(record.glyph === undefined ? {} : { glyph: record.glyph }),
        ...(record.color === undefined ? {} : { color: record.color }),
        sessionIds: [...record.sessionIds],
        createdAt: record.createdAt,
        updatedAt: now(),
        ...(parentId === undefined ? {} : { parentId }),
      })
      await this.writeFolderOrder(this.insertBefore(this.global().folderIds, id, beforeId))
    })
  }

  /**
   * Delete one folder and its descendant folders. Their Sessions become
   * unassigned; Session logs are not touched here.
   * @param id - folder to delete.
   * @returns deleted folder ids.
   */
  deleteFolder(id: string): Promise<readonly string[]> {
    return this.enqueue(async () => {
      this.requireFolder(id)
      const data = this.snapshot()
      const folders = data.folders.map(entry => ({ id: entry.id, parentId: entry.record.parentId }))
      const doomed = new Set(this.descendants(id, folders, folder => folder.parentId))
      await this.table('folders').deleteMany([...doomed])
      const state = this.global()
      await this.writeFolderOrder(state.folderIds.filter(candidate => !doomed.has(candidate)))
      return [...doomed]
    })
  }

  /**
   * Place one Session into a folder of its Workspace, or at the Workspace root.
   * @param workspaceId - owning Workspace.
   * @param sessionId - Session to place.
   * @param folderId - target folder in the same Workspace; undefined clears placement.
   */
  placeSession(workspaceId: string, sessionId: string, folderId?: string): Promise<void> {
    return this.enqueue(async () => {
      if (folderId !== undefined) {
        const target = this.requireFolder(folderId)
        if (target.workspaceId !== workspaceId) {
          throw new OrganizationStoreError('wrong-workspace', `folder '${folderId}' belongs to another Workspace`)
        }
      }
      for (const [id, record] of this.table('folders').entries()) {
        if (record.workspaceId !== workspaceId || !record.sessionIds.includes(sessionId)) continue
        if (id === folderId) return
        await this.table('folders').put(id, {
          ...record,
          sessionIds: record.sessionIds.filter(candidate => candidate !== sessionId),
          updatedAt: now(),
        })
      }
      if (folderId === undefined) return
      const current = this.requireFolder(folderId)
      if (current.sessionIds.includes(sessionId)) return
      await this.table('folders').put(folderId, {
        ...current,
        sessionIds: [...current.sessionIds, sessionId],
        updatedAt: now(),
      })
    })
  }

  /**
   * Set or clear the glyph and accent color of one node.
   * @param kind - node kind.
   * @param id - node identity.
   * @param patch - fields to change; `null` clears a field.
   */
  setGlyph(kind: OrganizableKind, id: string, patch: GlyphPatch): Promise<void> {
    return this.enqueue(async () => {
      const resolve = (current: string | undefined): string | undefined =>
        patch.glyph === null ? undefined : patch.glyph ?? current
      const resolveColor = (current: string | undefined): string | undefined =>
        patch.color === null ? undefined : patch.color ?? current
      switch (kind) {
        case 'project': {
          const record = this.requireProject(id)
          const glyph = resolve(record.glyph)
          const color = resolveColor(record.color)
          await this.table('projects').put(id, {
            title: record.title,
            ...(record.parentId === undefined ? {} : { parentId: record.parentId }),
            ...(glyph === undefined ? {} : { glyph }),
            ...(color === undefined ? {} : { color }),
            createdAt: record.createdAt,
            updatedAt: now(),
          })
          return
        }
        case 'folder': {
          const record = this.requireFolder(id)
          const glyph = resolve(record.glyph)
          const color = resolveColor(record.color)
          await this.table('folders').put(id, {
            workspaceId: record.workspaceId,
            title: record.title,
            ...(record.parentId === undefined ? {} : { parentId: record.parentId }),
            ...(glyph === undefined ? {} : { glyph }),
            ...(color === undefined ? {} : { color }),
            sessionIds: [...record.sessionIds],
            createdAt: record.createdAt,
            updatedAt: now(),
          })
          return
        }
        case 'workspace': {
          const current = this.table('workspace_meta').get(id) ?? {}
          const glyph = resolve(current.glyph)
          const color = resolveColor(current.color)
          if (glyph === undefined && color === undefined && current.projectId === undefined) {
            await this.table('workspace_meta').delete(id)
          } else {
            await this.table('workspace_meta').put(id, {
              ...(current.projectId === undefined ? {} : { projectId: current.projectId }),
              ...(glyph === undefined ? {} : { glyph }),
              ...(color === undefined ? {} : { color }),
            })
          }
          return
        }
        case 'session': {
          const current = this.table('session_meta').get(id) ?? {}
          const glyph = resolve(current.glyph)
          const color = resolveColor(current.color)
          if (glyph === undefined && color === undefined && current.title === undefined) {
            await this.table('session_meta').delete(id)
          } else {
            await this.table('session_meta').put(id, {
              ...(current.title === undefined ? {} : { title: current.title }),
              ...(glyph === undefined ? {} : { glyph }),
              ...(color === undefined ? {} : { color }),
            })
          }
          return
        }
      }
    })
  }

  /**
   * Set or clear the sidebar label of one Session. The label lives beside the
   * Session's glyph so renaming never needs the Session's own write handle,
   * which a running or externally owned Session holds.
   * @param id - Session identity.
   * @param title - new label; `null` restores the Session's own title.
   */
  setSessionTitle(id: string, title: string | null): Promise<void> {
    return this.enqueue(async () => {
      const current = this.table('session_meta').get(id) ?? {}
      const label = title === null ? undefined : this.requireTitle(title)
      if (label === undefined && current.glyph === undefined && current.color === undefined) {
        await this.table('session_meta').delete(id)
        return
      }
      await this.table('session_meta').put(id, {
        ...(label === undefined ? {} : { title: label }),
        ...(current.glyph === undefined ? {} : { glyph: current.glyph }),
        ...(current.color === undefined ? {} : { color: current.color }),
      })
    })
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.tail.then(operation)
    this.tail = run.then(() => undefined, () => undefined)
    return run
  }

  private requireTitle(title: string): string {
    const trimmed = title.trim()
    if (trimmed === '') throw new OrganizationStoreError('empty-title', 'A title is required')
    return trimmed
  }

  private requireProject(id: string): ProjectRecord {
    const record = this.table('projects').get(id)
    if (record === undefined) {
      throw new OrganizationStoreError('unknown-project', `Project '${id}' does not exist`)
    }
    return record
  }

  private requireFolder(id: string): FolderRecord {
    const record = this.table('folders').get(id)
    if (record === undefined) {
      throw new OrganizationStoreError('unknown-folder', `Folder '${id}' does not exist`)
    }
    return record
  }

  private requireNotDescendant(id: string, candidateParentId: string, kind: 'project' | 'folder' = 'project'): void {
    const table = kind === 'project' ? this.table('projects') : this.table('folders')
    const seen = new Set<string>()
    let cursor: string | undefined = candidateParentId
    while (cursor !== undefined && !seen.has(cursor)) {
      if (cursor === id) {
        throw new OrganizationStoreError('cycle', `'${id}' cannot move below itself`)
      }
      seen.add(cursor)
      const record = table.get(cursor)
      cursor = record?.parentId
    }
  }

  private descendants<T extends { readonly id: string }>(
    rootId: string,
    entries: readonly T[],
    parentOf: (entry: T) => string | undefined,
  ): string[] {
    const children = new Map<string | undefined, string[]>()
    for (const entry of entries) {
      const parent = parentOf(entry)
      const bucket = children.get(parent) ?? []
      bucket.push(entry.id)
      children.set(parent, bucket)
    }
    const out: string[] = []
    const stack = [rootId]
    while (stack.length > 0) {
      const id = stack.pop() as string
      out.push(id)
      for (const child of children.get(id) ?? []) stack.push(child)
    }
    return out
  }

  private insertBefore(order: readonly string[], id: string, beforeId?: string): string[] {
    const without = order.filter(candidate => candidate !== id)
    const at = beforeId === undefined ? -1 : without.indexOf(beforeId)
    if (at === -1) return [...without, id]
    return [...without.slice(0, at), id, ...without.slice(at)]
  }

  private async writeProjectOrder(projectIds: readonly string[]): Promise<void> {
    await this.domain.global.set({ projectIds: [...projectIds], folderIds: [...this.global().folderIds] })
  }

  private async writeFolderOrder(folderIds: readonly string[]): Promise<void> {
    await this.domain.global.set({ projectIds: [...this.global().projectIds], folderIds: [...folderIds] })
  }
}
