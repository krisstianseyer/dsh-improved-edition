/** React-free Client organization state and commands over the Workspace Remote namespace. */

import { Service, type Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { notifySubscribers } from '@deepseek-ai/dsh-client-store'
import type { RemoteFailure, RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  FolderCreateRequest,
  FolderDeleteRequest,
  FolderId,
  FolderMoveRequest,
  OrganizationGlyphRequest,
  OrganizationSnapshot,
  ProjectCreateRequest,
  ProjectId,
  ProjectMoveRequest,
  ProjectRenameRequest,
  SessionPlacementRequest,
  SessionTitleRequest,
  WorkspaceAssignProjectRequest,
  WorkspaceId,
} from '../types.ts'
import type { WorkspaceRemote } from './model.ts'

/** Immutable Client organization state. */
export interface OrganizationState {
  readonly organization: OrganizationSnapshot
  readonly state: 'loading' | 'ready' | 'error'
  readonly error: RemoteFailure | null
}

/** Bare observable source for organization state. */
export interface OrganizationSource {
  /** Read the identity-stable current snapshot. */
  getSnapshot(): OrganizationState
  /**
   * Subscribe to snapshot changes.
   * @param listener - invalidation callback.
   * @returns unsubscribe function.
   */
  subscribe(listener: () => void): () => void
}

const EMPTY: OrganizationSnapshot = { projects: [], folders: [], workspaceMeta: [], sessionMeta: [] }

function failure(operation: string, error: RemoteFailure): Error {
  return new Error(`organization ${operation} failed: ${error.code}: ${error.message}`)
}

/**
 * Client organization projection. Full snapshots replace the previous one, so
 * unary replies and stream frames converge without per-row reconciliation.
 */
export class ClientOrganizationModel implements OrganizationSource {
  private data: OrganizationSnapshot = EMPTY
  private state: OrganizationState['state'] = 'loading'
  private error: RemoteFailure | null = null
  private readonly listeners = new Set<() => void>()
  private cache: OrganizationState
  private dirty = false

  /** @param remote - generated Workspace Remote namespace carrying organization verbs. */
  constructor(private readonly remote: WorkspaceRemote) {
    this.cache = this.build()
  }

  /**
   * Replace state from one stream frame or unary reply.
   * @param value - complete Host snapshot.
   */
  replace(value: OrganizationSnapshot): void {
    this.data = value
    this.state = 'ready'
    this.error = null
    this.invalidate()
  }

  /**
   * Publish a terminal stream failure while keeping the last snapshot visible.
   * @param error - transport or protocol failure.
   */
  fail(error: unknown): void {
    this.state = 'error'
    this.error = error as RemoteFailure
    this.invalidate()
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  getSnapshot(): OrganizationState {
    this.refresh()
    return this.cache
  }

  /** @param input - new Project request. */
  async createProject(input: ProjectCreateRequest): Promise<void> {
    await this.command('createProject', this.remote.createProject(input))
  }

  /** @param input - Project identity and new title. */
  async renameProject(input: ProjectRenameRequest): Promise<void> {
    await this.command('renameProject', this.remote.renameProject(input))
  }

  /** @param input - Project move request. */
  async moveProject(input: ProjectMoveRequest): Promise<void> {
    await this.command('moveProject', this.remote.moveProject(input))
  }

  /** @param projectId - Project to delete. */
  async deleteProject(projectId: ProjectId): Promise<void> {
    await this.command('deleteProject', this.remote.deleteProject({ projectId }))
  }

  /** @param input - Workspace-to-Project assignment. */
  async assignWorkspaceProject(input: WorkspaceAssignProjectRequest): Promise<void> {
    await this.command('assignWorkspaceProject', this.remote.assignWorkspaceProject(input))
  }

  /** @param input - new folder request. */
  async createFolder(input: FolderCreateRequest): Promise<void> {
    await this.command('createFolder', this.remote.createFolder(input))
  }

  /** @param input - folder rename request. */
  async renameFolder(input: { readonly folderId: FolderId; readonly title: string }): Promise<void> {
    await this.command('renameFolder', this.remote.renameFolder(input))
  }

  /** @param input - folder move request. */
  async moveFolder(input: FolderMoveRequest): Promise<void> {
    await this.command('moveFolder', this.remote.moveFolder(input))
  }

  /** @param input - folder deletion request. */
  async deleteFolder(input: FolderDeleteRequest): Promise<void> {
    await this.command('deleteFolder', this.remote.deleteFolder(input))
  }

  /** @param input - Session placement request. */
  async placeSession(input: SessionPlacementRequest): Promise<void> {
    await this.command('placeSession', this.remote.placeSession(input))
  }

  /** @param glyph/color mutation. */
  async setGlyph(input: OrganizationGlyphRequest): Promise<void> {
    await this.command('setOrganizationGlyph', this.remote.setOrganizationGlyph(input))
  }

  /** @param input - Sidebar-label mutation. */
  async setSessionTitle(input: SessionTitleRequest): Promise<void> {
    await this.command('setOrganizationSessionTitle', this.remote.setOrganizationSessionTitle(input))
  }

  private async command(operation: string, result: Promise<RemoteResult<OrganizationSnapshot>>): Promise<void> {
    const settled = await result
    if (!settled.ok) throw failure(operation, settled.error)
    this.replace(settled.value)
  }

  private build(): OrganizationState {
    return { organization: this.data, state: this.state, error: this.error }
  }

  private invalidate(): void {
    this.dirty = true
    notifySubscribers(this.listeners, '[workspace-controller]')
  }

  private refresh(): void {
    if (!this.dirty) return
    this.dirty = false
    this.cache = this.build()
  }
}

/** Client service face for organization commands and live state. */
export interface IOrganization {
  /** Complete Projects, folders, and node metadata. */
  readonly state: OrganizationSource
  createProject(input: ProjectCreateRequest): Promise<void>
  renameProject(input: ProjectRenameRequest): Promise<void>
  moveProject(input: ProjectMoveRequest): Promise<void>
  deleteProject(projectId: ProjectId): Promise<void>
  assignWorkspaceProject(workspaceId: WorkspaceId, projectId?: ProjectId): Promise<void>
  createFolder(input: FolderCreateRequest): Promise<void>
  renameFolder(folderId: FolderId, title: string): Promise<void>
  moveFolder(input: FolderMoveRequest): Promise<void>
  deleteFolder(folderId: FolderId): Promise<void>
  placeSession(workspaceId: WorkspaceId, sessionId: SessionId, folderId?: FolderId): Promise<void>
  setGlyph(input: OrganizationGlyphRequest): Promise<void>
  /** Set or clear one Session's sidebar label. */
  renameSession(sessionId: SessionId, title: string | null): Promise<void>
}

/** Owns the bare organization snapshot and organization commands. */
export class OrganizationController extends Service implements IOrganization {
  readonly state: OrganizationSource

  /**
   * @param ctx - Client root Context.
   * @param model - Remote-backed organization state model.
   */
  constructor(ctx: Context, private readonly model: ClientOrganizationModel) {
    super(ctx, 'organization')
    this.state = model
  }

  async createProject(input: ProjectCreateRequest): Promise<void> {
    await this.model.createProject(input)
  }

  async renameProject(input: ProjectRenameRequest): Promise<void> {
    await this.model.renameProject(input)
  }

  async moveProject(input: ProjectMoveRequest): Promise<void> {
    await this.model.moveProject(input)
  }

  async deleteProject(projectId: ProjectId): Promise<void> {
    await this.model.deleteProject(projectId)
  }

  async assignWorkspaceProject(workspaceId: WorkspaceId, projectId?: ProjectId): Promise<void> {
    await this.model.assignWorkspaceProject({
      workspaceId,
      ...(projectId === undefined ? {} : { projectId }),
    })
  }

  async createFolder(input: FolderCreateRequest): Promise<void> {
    await this.model.createFolder(input)
  }

  async renameFolder(folderId: FolderId, title: string): Promise<void> {
    await this.model.renameFolder({ folderId, title })
  }

  async moveFolder(input: FolderMoveRequest): Promise<void> {
    await this.model.moveFolder(input)
  }

  async deleteFolder(folderId: FolderId): Promise<void> {
    await this.model.deleteFolder({ folderId })
  }

  async placeSession(workspaceId: WorkspaceId, sessionId: SessionId, folderId?: FolderId): Promise<void> {
    await this.model.placeSession({
      workspaceId,
      sessionId,
      ...(folderId === undefined ? {} : { folderId }),
    })
  }

  async setGlyph(input: OrganizationGlyphRequest): Promise<void> {
    await this.model.setGlyph(input)
  }

  /** @param sessionId - Session whose sidebar label changes. @param title - new label; `null` restores its own title. */
  async renameSession(sessionId: SessionId, title: string | null): Promise<void> {
    await this.model.setSessionTitle({ sessionId, title })
  }
}

/** Brand arbitrary UI strings for Remote requests. */
export const organizationIds = {
  project: (value: string): ProjectId => brandString<ProjectId>(value),
  folder: (value: string): FolderId => brandString<FolderId>(value),
}
