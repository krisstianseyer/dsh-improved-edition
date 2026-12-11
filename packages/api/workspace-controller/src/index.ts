/** Host Workspace Remote owner: explicit commands and reconnect-safe state. */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Workspace } from '@deepseek-ai/dsh-workspace'
import { WorkspaceCommands } from './commands.ts'
import { DirectoryPickerController } from './directory-picker.ts'
import { WorkspaceFeed, workspaceView } from './feed.ts'
import { OrganizationFeed } from './organization/feed.ts'
import { OrganizationStore, OrganizationStoreError } from './organization/store.ts'
import { defaultWorkspaceDirectory, validateDocumentsDirectory } from './default-directory.ts'
import type {
  FolderCreateRequest,
  FolderDeleteRequest,
  FolderMoveRequest,
  FolderRenameRequest,
  OrganizationGlyphRequest,
  OrganizationSnapshot,
  ProjectCreateRequest,
  ProjectMoveRequest,
  ProjectRenameRequest,
  ProjectTargetRequest,
  SessionPlacementRequest,
  SessionTitleRequest,
  WorkspaceAssignProjectRequest,
  WorkspaceArchiveSessionRequest,
  WorkspaceArchiveValue,
  WorkspaceArchiveAllSessionsRequest,
  WorkspaceArchiveAllSessionsValue,
  WorkspaceBaseline,
  WorkspaceCreateRequest,
  WorkspaceCreateValue,
  WorkspaceDeleteRequest,
  WorkspaceDeleteValue,
  WorkspaceFollowFrame,
  WorkspaceId,
  WorkspaceInsertBeforeRequest,
  WorkspaceInsertSessionBeforeRequest,
  WorkspaceOrderValue,
  WorkspacePinSessionRequest,
  WorkspacePinValue,
  WorkspaceRenameRequest,
  WorkspaceUnarchiveSessionRequest,
  WorkspaceUnpinSessionRequest,
  WorkspaceValue,
} from './types.ts'

export type * from './types.ts'
export { DirectoryPickerController } from './directory-picker.ts'

/** First-use directory policy for the Host account. */
export interface Config {
  /** Override the system Documents directory with a fully qualified path. */
  documentsDirectory?: string
  /** Maximum duration of the operating system's Documents lookup. */
  documentsLookupTimeoutMs?: number
}

/** Directory policy after schema defaults have been applied. */
type ResolvedConfig = Config & { documentsLookupTimeoutMs: number }

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host Workspace business API and Remote namespace owner. */
    workspaceController: WorkspaceController
  }
}

/** Host service backing the generated `ctx.remote.workspace` namespace. */
export class WorkspaceController extends TypertRemoteService {
  static inject = ['remoteAccess', 'typert', 'workspaceRegistry', 'storageDomain']

  static Config: z<Config, ResolvedConfig> = z.object({
    documentsDirectory: z.string(),
    documentsLookupTimeoutMs: z.natural().min(1).default(10_000),
  })

  private readonly config: ResolvedConfig
  private readonly commands: WorkspaceCommands
  private readonly feed: WorkspaceFeed
  private organizationStore?: OrganizationStore
  private organizationFeed?: OrganizationFeed

  /**
   * @param ctx - Host context containing the Workspace registry.
   * @param config - first-use directory policy.
   */
  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'workspaceController', { namespace: 'workspace' })
    ctx.typert.resources.register('workspace', { field: 'workspaceId' })
    this.config = WorkspaceController.Config(config)
    if (this.config.documentsDirectory !== undefined) validateDocumentsDirectory(this.config.documentsDirectory)
    this.commands = new WorkspaceCommands(ctx)
    this.feed = new WorkspaceFeed(ctx)
    // This package is the Loader entry for both Remote owners it hosts: the
    // directory-picking seam is abstract and never an entry itself. The child
    // stays pending until a picking backend is composed, so a host without one
    // registers no picking namespace instead of answering an unservable verb.
    ctx.plugin(DirectoryPickerController)
  }

  /** Open the organization domain and start its feed before Remote calls are served. */
  protected async [Service.init](): Promise<void> {
    const store = await OrganizationStore.open(this.ctx)
    this.ctx.effect(() => () => store.close(), 'workspace-controller.organizationClose')
    this.organizationStore = store
    this.organizationFeed = new OrganizationFeed(this.ctx, store)
  }

  /**
   * Create or idempotently resolve one Workspace over an existing directory.
   * @param request - directory path to register.
   * @returns the Workspace and whether this call created it.
   */
  @Remote('create')
  create(request: WorkspaceCreateRequest): Promise<WorkspaceCreateValue> {
    return this.commands.create(request)
  }

  /**
   * Initialize or reuse the default Workspace during first-use startup. The
   * directory name is fixed, so the Host never renames or relocates an
   * existing default; its initial title is that same name, which browser
   * consumers label in the reader's language.
   * @param signal - caller lifetime; cancels native directory lookup.
   * @returns the durable Workspace, or undefined when first-use initialization is ineligible; creates no Session or message.
   */
  @Remote('initializeDefault')
  async initializeDefault(signal: AbortSignal): Promise<WorkspaceValue | undefined> {
    const workspace = await this.ctx.workspaceRegistry.initializeDefault(async () => {
      const timeout = AbortSignal.timeout(this.config.documentsLookupTimeoutMs)
      return await defaultWorkspaceDirectory(
        this.config.documentsDirectory, AbortSignal.any([signal, timeout]),
      )
    })
    return workspace === undefined ? undefined : { workspace: workspaceView(workspace) }
  }

  /**
   * Rename one Workspace to a unique non-blank title.
   * @param request - Workspace identity and proposed title.
   * @returns the updated Workspace projection.
   */
  @Remote('rename')
  rename(request: WorkspaceRenameRequest): Promise<WorkspaceValue> {
    return this.commands.rename(request)
  }

  /**
   * Remove one Workspace registration while retaining files and Sessions.
   * @param request - Workspace identity to remove.
   * @returns deletion confirmation.
   */
  @Remote('delete')
  delete(request: WorkspaceDeleteRequest): Promise<WorkspaceDeleteValue> {
    return this.commands.delete(request)
  }

  /**
   * Move one Workspace within the registry display order.
   * @param request - moved Workspace and optional anchor.
   * @returns the complete resulting Workspace order.
   */
  @Remote('insertBefore')
  insertBefore(request: WorkspaceInsertBeforeRequest): Promise<WorkspaceOrderValue> {
    return this.commands.insertBefore(request)
  }

  /**
   * Move one accounted Session within a Workspace.
   * @param request - Workspace, Session, and optional anchor identities.
   * @returns the updated Workspace projection.
   */
  @Remote('insertSessionBefore')
  insertSessionBefore(request: WorkspaceInsertSessionBeforeRequest): Promise<WorkspaceValue> {
    return this.commands.insertSessionBefore(request)
  }

  /**
   * Hide one known Session from Workspace grouping surfaces.
   * @param request - Session identity to archive.
   * @returns the complete resulting archive set.
   */
  @Remote('archiveSession')
  archiveSession(request: WorkspaceArchiveSessionRequest): Promise<WorkspaceArchiveValue> {
    return this.commands.archiveSession(request)
  }

  /**
   * Restore one archived Session to Workspace grouping surfaces.
   * @param request - Session identity to unarchive.
   * @returns the complete resulting archive set.
   */
  @Remote('unarchiveSession')
  unarchiveSession(request: WorkspaceUnarchiveSessionRequest): Promise<WorkspaceArchiveValue> {
    return this.commands.unarchiveSession(request)
  }

  /**
   * Hide every unarchived Session of one Workspace from grouping surfaces,
   * keeping the Workspace. Refused as `workspace/sessions-active` without a
   * write while any of them has running work.
   * @param request - Workspace identity.
   * @returns the complete resulting archive set and the Sessions this call archived.
   */
  @Remote('archiveAllSessions')
  archiveAllSessions(
    request: WorkspaceArchiveAllSessionsRequest,
  ): Promise<WorkspaceArchiveAllSessionsValue> {
    return this.commands.archiveAllSessions(request)
  }

  /**
   * Surface one known unarchived Session ahead of unpinned Sessions.
   * @param request - Session identity to pin.
   * @returns the complete resulting pin set, most recently pinned first.
   */
  @Remote('pinSession')
  pinSession(request: WorkspacePinSessionRequest): Promise<WorkspacePinValue> {
    return this.commands.pinSession(request)
  }

  /**
   * Remove one Session's pin without changing its saved Session order.
   * @param request - Session identity to unpin.
   * @returns the complete resulting pin set, most recently pinned first.
   */
  @Remote('unpinSession')
  unpinSession(request: WorkspaceUnpinSessionRequest): Promise<WorkspacePinValue> {
    return this.commands.unpinSession(request)
  }

  /**
   * Stream a complete Workspace baseline followed by ordered increments. A
   * non-owner receives only the Workspaces and Sessions `allows()` admits.
   * When a delivered Workspace is no longer admitted at its next change or
   * the next order change, the stream sends a `replace` frame with the
   * complete filtered state instead of a `remove`, because a Client never
   * resurrects a removed Workspace; a `remove` frame reports a deletion and
   * reaches only a Client that received that Workspace.
   * @param signal - generation cancellation.
   * @returns baseline followed by ordered Workspace increments.
   */
  @Remote({ mode: 'stream' })
  async *follow(signal: AbortSignal): AsyncIterable<WorkspaceFollowFrame> {
    const access = this.ctx.remoteAccess
    const visible = (workspaceId: WorkspaceId): boolean => access.allows({ kind: 'workspace', id: workspaceId })
    const sessions = (sessionIds: readonly SessionId[]): SessionId[] =>
      sessionIds.filter(sessionId => access.allows({ kind: 'session', id: sessionId }))
    /** Workspaces this generation has delivered and not yet removed. */
    const delivered = new Set<WorkspaceId>()
    /** The admitted part of `value`; it becomes the delivered set. */
    const filtered = (value: WorkspaceBaseline): WorkspaceBaseline => {
      const items = value.items.filter(item => visible(item.workspaceId))
      delivered.clear()
      for (const item of items) delivered.add(item.workspaceId)
      return {
        items: items.map(item => ({ ...item, sessionIds: sessions(item.sessionIds) })),
        archivedSessionIds: sessions(value.archivedSessionIds),
        pinnedSessionIds: sessions(value.pinnedSessionIds),
      }
    }
    for await (const frame of this.feed.follow(signal)) {
      switch (frame.type) {
        case 'baseline':
          yield { type: 'baseline', value: filtered(frame.value) }
          break
        case 'upsert': {
          const workspaceId = frame.workspace.workspaceId
          if (visible(workspaceId)) {
            delivered.add(workspaceId)
            yield { type: 'upsert', workspace: { ...frame.workspace, sessionIds: sessions(frame.workspace.sessionIds) } }
          } else if (delivered.has(workspaceId)) {
            yield { type: 'replace', value: filtered(this.feed.baseline()) }
          }
          break
        }
        case 'remove':
          if (delivered.delete(frame.workspaceId)) yield frame
          break
        case 'order':
          if (frame.workspaceIds.some(workspaceId => delivered.has(workspaceId) && !visible(workspaceId))) {
            yield { type: 'replace', value: filtered(this.feed.baseline()) }
          } else {
            yield { type: 'order', workspaceIds: frame.workspaceIds.filter(visible) }
          }
          break
        case 'archived':
          yield { type: 'archived', archivedSessionIds: sessions(frame.archivedSessionIds) }
          break
        case 'pinned':
          yield { type: 'pinned', pinnedSessionIds: sessions(frame.pinnedSessionIds) }
          break
        /* v8 ignore next -- closed follow-frame union. */
        default:
          assertNever(frame)
      }
    }
  }

  /**
   * Read the complete organization projection.
   * @returns Projects, Workspace folders, and node metadata.
   */
  @Remote('organizationSnapshot')
  organizationSnapshot(): Promise<OrganizationSnapshot> {
    return Promise.resolve(this.requireOrganizationFeed().baseline())
  }

  /**
   * Stream the complete organization projection, starting with one baseline.
   * @param signal - generation cancellation.
   * @returns whole snapshots in commit order.
   */
  @Remote({ mode: 'stream' })
  async *followOrganization(signal: AbortSignal): AsyncIterable<OrganizationSnapshot> {
    yield* this.requireOrganizationFeed().follow(signal)
  }

  /**
   * Create one Project.
   * @param request - title, optional parent, optional order anchor.
   * @returns the organization snapshot after the write.
   */
  @Remote('createProject')
  createProject(request: ProjectCreateRequest): Promise<OrganizationSnapshot> {
    return this.organizationMutation(() =>
      this.requireOrganizationStore().createProject(request.title, request.parentId, request.beforeProjectId))
  }

  /**
   * Rename one Project.
   * @param request - Project identity and new title.
   * @returns the organization snapshot after the write.
   */
  @Remote('renameProject')
  renameProject(request: ProjectRenameRequest): Promise<OrganizationSnapshot> {
    return this.organizationMutation(() =>
      this.requireOrganizationStore().renameProject(request.projectId, request.title))
  }

  /**
   * Reparent or reorder one Project.
   * @param request - Project identity, optional new parent, optional anchor.
   * @returns the organization snapshot after the write.
   */
  @Remote('moveProject')
  moveProject(request: ProjectMoveRequest): Promise<OrganizationSnapshot> {
    return this.organizationMutation(() =>
      this.requireOrganizationStore().moveProject(request.projectId, request.parentId, request.beforeProjectId))
  }

  /**
   * Delete one Project and its descendant Projects; grouped Workspaces become
   * ungrouped. Session logs and Workspace registrations are kept.
   * @param request - Project to delete.
   * @returns the organization snapshot after the write.
   */
  @Remote('deleteProject')
  deleteProject(request: ProjectTargetRequest): Promise<OrganizationSnapshot> {
    return this.organizationMutation(() =>
      this.requireOrganizationStore().deleteProject(request.projectId))
  }

  /**
   * Group or ungroup one Workspace under a Project.
   * @param request - Workspace identity and optional target Project.
   * @returns the organization snapshot after the write.
   */
  @Remote('assignWorkspaceProject')
  assignWorkspaceProject(request: WorkspaceAssignProjectRequest): Promise<OrganizationSnapshot> {
    this.requireWorkspaceRecord(request.workspaceId)
    return this.organizationMutation(() =>
      this.requireOrganizationStore().assignWorkspace(request.workspaceId, request.projectId))
  }

  /**
   * Create one folder inside a Workspace.
   * @param request - owning Workspace, title, optional parent and anchor.
   * @returns the organization snapshot after the write.
   */
  @Remote('createFolder')
  createFolder(request: FolderCreateRequest): Promise<OrganizationSnapshot> {
    this.requireWorkspaceRecord(request.workspaceId)
    return this.organizationMutation(() =>
      this.requireOrganizationStore().createFolder(
        request.workspaceId, request.title, request.parentId, request.beforeFolderId,
      ))
  }

  /**
   * Rename one folder.
   * @param request - folder identity and new title.
   * @returns the organization snapshot after the write.
   */
  @Remote('renameFolder')
  renameFolder(request: FolderRenameRequest): Promise<OrganizationSnapshot> {
    return this.organizationMutation(() =>
      this.requireOrganizationStore().renameFolder(request.folderId, request.title))
  }

  /**
   * Reparent or reorder one folder inside its Workspace.
   * @param request - folder identity, optional new parent, optional anchor.
   * @returns the organization snapshot after the write.
   */
  @Remote('moveFolder')
  moveFolder(request: FolderMoveRequest): Promise<OrganizationSnapshot> {
    return this.organizationMutation(() =>
      this.requireOrganizationStore().moveFolder(request.folderId, request.parentId, request.beforeFolderId))
  }

  /**
   * Delete one folder and its descendants. Their Sessions become unassigned;
   * Session logs are kept.
   * @param request - folder to delete.
   * @returns the organization snapshot after the write.
   */
  @Remote('deleteFolder')
  deleteFolder(request: FolderDeleteRequest): Promise<OrganizationSnapshot> {
    if (request.deleteSessions === true) {
      return Promise.reject(new RemoteError(
        'organization/invalid',
        'Folder deletion with Session logs is not available in this build',
        { reason: 'delete-sessions-unavailable' },
      ))
    }
    return this.organizationMutation(() =>
      this.requireOrganizationStore().deleteFolder(request.folderId))
  }

  /**
   * Place one Session into a folder of its Workspace, or at the Workspace root.
   * @param request - Workspace, Session, and optional target folder.
   * @returns the organization snapshot after the write.
   */
  @Remote('placeSession')
  placeSession(request: SessionPlacementRequest): Promise<OrganizationSnapshot> {
    const workspace = this.requireWorkspaceRecord(request.workspaceId)
    if (!workspace.sessionIds.includes(request.sessionId)) {
      return Promise.reject(new RemoteError(
        'organization/invalid',
        `Session '${request.sessionId}' does not belong to Workspace '${request.workspaceId}'`,
        { reason: 'session-not-in-workspace' },
      ))
    }
    return this.organizationMutation(() =>
      this.requireOrganizationStore().placeSession(request.workspaceId, request.sessionId, request.folderId))
  }

  /**
   * Set or clear the glyph and accent color of any organizable node.
   * @param request - node kind and identity plus optional glyph/color changes.
   * @returns the organization snapshot after the write.
   */
  @Remote('setOrganizationGlyph')
  setOrganizationGlyph(request: OrganizationGlyphRequest): Promise<OrganizationSnapshot> {
    return this.organizationMutation(() => this.requireOrganizationStore().setGlyph(
      request.kind, request.id, {
        ...(request.glyph === undefined ? {} : { glyph: request.glyph }),
        ...(request.color === undefined ? {} : { color: request.color }),
      },
    ))
  }

  /**
   * Set or clear the sidebar label of one Session.
   * @param request - Session identity and the new label; `null` restores its own title.
   * @returns the organization snapshot after the write.
   */
  @Remote('setOrganizationSessionTitle')
  setOrganizationSessionTitle(request: SessionTitleRequest): Promise<OrganizationSnapshot> {
    return this.organizationMutation(() =>
      this.requireOrganizationStore().setSessionTitle(request.sessionId, request.title))
  }

  private async organizationMutation(operation: () => Promise<unknown>): Promise<OrganizationSnapshot> {
    try {
      await operation()
    } catch (error) {
      throw organizationError(error)
    }
    return this.requireOrganizationFeed().baseline()
  }

  private requireOrganizationStore(): OrganizationStore {
    if (this.organizationStore === undefined) throw new Error('organization store is not ready')
    return this.organizationStore
  }

  private requireOrganizationFeed(): OrganizationFeed {
    if (this.organizationFeed === undefined) throw new Error('organization feed is not ready')
    return this.organizationFeed
  }

  private requireWorkspaceRecord(workspaceId: WorkspaceId): Workspace {
    const workspace = this.ctx.workspaceRegistry.get(workspaceId)
    if (workspace === undefined) {
      throw new RemoteError(
        'organization/invalid',
        `Workspace '${workspaceId}' does not exist`,
        { reason: 'unknown-workspace' },
      )
    }
    return workspace
  }
}

/** Map a store failure to its stable Remote error. */
function organizationError(error: unknown): unknown {
  if (!(error instanceof OrganizationStoreError)) return error
  return new RemoteError(
    'organization/invalid',
    error.message,
    { reason: error.code },
    { cause: error },
  )
}

/* v8 ignore next 3 -- closed-union backstop. */
function assertNever(value: never): never {
  throw new Error(`unreachable Workspace follow frame: ${JSON.stringify(value)}`)
}

export default WorkspaceController
