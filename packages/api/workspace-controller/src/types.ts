/**
 * Browser-safe request, result, and state-stream vocabulary for the Workspace
 * and directory-picking Remote namespaces this package owns. The picking seam
 * declares its own listing types, so they are re-exported here rather than
 * restated: a browser consumer reads the very declaration the backend answers.
 */

import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionActivity, WorkspaceId } from '@deepseek-ai/dsh-workspace/types'

/** Stable identity of one Project record. */
export type ProjectId = Branded<'ProjectId'>

/** Stable identity of one Workspace folder record. */
export type FolderId = Branded<'FolderId'>

export type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
export type {
  SessionActivity, SessionActivityItem, SessionActivityKind, SessionActivityKindMap,
} from '@deepseek-ai/dsh-workspace/types'
export type { DirectoryEntry, DirectoryListing } from '@deepseek-ai/dsh-host-directory-picker/types'

/** One durable Workspace projected for browser consumers. */
export interface WorkspaceView {
  readonly workspaceId: WorkspaceId
  /** Canonical host directory path. */
  readonly path: string
  /** User-visible title. */
  readonly title: string
  /** Sessions accounted to this Workspace in manual order. */
  readonly sessionIds: readonly SessionId[]
  /** ISO-8601 creation instant. */
  readonly createdAt: string
  /** ISO-8601 last-mutation instant. */
  readonly updatedAt: string
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The requested directory cannot back a Workspace. */
    'workspace/invalid-path': { readonly path: string }
    /** Another Workspace already uses the requested name. */
    'workspace/name-conflict': { readonly name: string }
    /**
     * The Session still has running work — its own turn, a subagent, a
     * background job, or an active schedule — so archiving was refused
     * without a write; `activity` names what must stop first.
     */
    'workspace/session-active': {
      readonly sessionId: SessionId
      readonly activity: readonly SessionActivity[]
    }
    /**
     * At least one of the Workspace's unarchived Sessions still has running
     * work, so archiving its Sessions was refused without a write; `sessions`
     * names every active Session and what must stop first.
     */
    'workspace/sessions-active': {
      readonly workspaceId: WorkspaceId
      readonly sessions: readonly {
        readonly sessionId: SessionId
        readonly activity: readonly SessionActivity[]
      }[]
    }
    /** The Session or its anchor is not in the Workspace's manual order. */
    'workspace/move-invalid': {
      readonly workspaceId: WorkspaceId
      readonly sessionId: SessionId
      readonly beforeSessionId?: SessionId
    }
    /** The verb needs an interaction the composed backend does not serve. */
    'directory-picker/unavailable': { readonly capability: string }
    /** The target is not fully qualified, or the backend cannot list it. */
    'directory-picker/unreadable': { readonly path: string }
    /** A child of that name is already there. */
    'directory-picker/exists': { readonly path: string }
    /** The parent is not fully qualified, the name is not one segment, or creation failed. */
    'directory-picker/create-failed': { readonly path: string }
    /** The addressed Project or folder does not exist. */
    'organization/not-found': { readonly kind: 'project' | 'folder'; readonly id: string }
    /** Moving a Project or folder below itself would create a cycle. */
    'organization/cycle': { readonly id: string }
    /** The folder or Session belongs to a different Workspace. */
    'organization/wrong-workspace': { readonly id: string }
    /** A title is blank, or the addressed Workspace is unknown. */
    'organization/invalid': { readonly reason: string }
  }
}

/** Existing directory requested for Workspace adoption. */
export interface WorkspaceCreateRequest {
  readonly path: string
}

/** Created or previously registered Workspace. */
export interface WorkspaceCreateValue {
  readonly workspace: WorkspaceView
  readonly created: boolean
}

/** Workspace title mutation. */
export interface WorkspaceRenameRequest {
  readonly workspaceId: WorkspaceId
  readonly title: string
}

/** Workspace mutation returning the complete changed row. */
export interface WorkspaceValue {
  readonly workspace: WorkspaceView
}

/** Workspace registration deletion. */
export interface WorkspaceDeleteRequest {
  readonly workspaceId: WorkspaceId
}

/** Receipt after one Workspace registration is deleted. */
export interface WorkspaceDeleteValue {
  readonly deleted: true
}

/** DOM-insertBefore-like Workspace order mutation. */
export interface WorkspaceInsertBeforeRequest {
  readonly workspaceId: WorkspaceId
  readonly beforeWorkspaceId?: WorkspaceId
}

/** Complete Workspace registry order after a mutation. */
export interface WorkspaceOrderValue {
  readonly workspaceIds: readonly WorkspaceId[]
}

/** DOM-insertBefore-like Session membership order mutation. */
export interface WorkspaceInsertSessionBeforeRequest {
  readonly workspaceId: WorkspaceId
  readonly sessionId: SessionId
  readonly beforeSessionId?: SessionId
}

/** Session requested for archival from Workspace grouping surfaces. */
export interface WorkspaceArchiveSessionRequest {
  readonly sessionId: SessionId
  /**
   * Stop the Session's running work — its turn, subagent descendants, owned
   * background jobs, and active schedules — instead of refusing the archive
   * as `workspace/session-active`. The stops are requested before the
   * archive write and are not awaited; the response arrives once the archive
   * set is durable.
   */
  readonly stopActivity?: boolean
}

/** Session requested for restoration from the archived Session list. */
export interface WorkspaceUnarchiveSessionRequest {
  readonly sessionId: SessionId
}

/** Complete archived Session set after a mutation. */
export interface WorkspaceArchiveValue {
  readonly archivedSessionIds: readonly SessionId[]
}

/** Workspace whose unarchived Sessions are requested for archival. */
export interface WorkspaceArchiveAllSessionsRequest {
  readonly workspaceId: WorkspaceId
}

/** Archive result for one Workspace's Sessions. */
export interface WorkspaceArchiveAllSessionsValue extends WorkspaceArchiveValue {
  /** Sessions this call archived, in Workspace order; empty when every member was already archived. */
  readonly newlyArchivedSessionIds: readonly SessionId[]
}

/** Session requested for pinning ahead of unpinned Sessions on grouping surfaces. */
export interface WorkspacePinSessionRequest {
  readonly sessionId: SessionId
}

/** Session requested for removal from the pin set. */
export interface WorkspaceUnpinSessionRequest {
  readonly sessionId: SessionId
}

/** Complete pinned Session set after a mutation, most recently pinned first. */
export interface WorkspacePinValue {
  readonly pinnedSessionIds: readonly SessionId[]
}

/** Complete reconnect baseline for Workspace browser state. */
export interface WorkspaceBaseline {
  readonly items: readonly WorkspaceView[]
  readonly archivedSessionIds: readonly SessionId[]
  /** Registry-global pin set, most recently pinned first. */
  readonly pinnedSessionIds: readonly SessionId[]
}

/**
 * One ordered Workspace change after a generation's baseline. `replace`
 * carries the complete state that supersedes everything delivered before it
 * in the generation; it is a change, not a new generation's opening frame.
 */
export type WorkspaceFollowIncrement =
  | { readonly type: 'replace'; readonly value: WorkspaceBaseline }
  | { readonly type: 'upsert'; readonly workspace: WorkspaceView }
  | { readonly type: 'remove'; readonly workspaceId: WorkspaceId }
  | { readonly type: 'order'; readonly workspaceIds: readonly WorkspaceId[] }
  | { readonly type: 'archived'; readonly archivedSessionIds: readonly SessionId[] }
  | { readonly type: 'pinned'; readonly pinnedSessionIds: readonly SessionId[] }

/** Workspace state stream; every generation starts with exactly one baseline. */
export type WorkspaceFollowFrame =
  | { readonly type: 'baseline'; readonly value: WorkspaceBaseline }
  | WorkspaceFollowIncrement

/** One Project projected for browser consumers. */
export interface ProjectView {
  readonly projectId: ProjectId
  /** Parent Project; absent for a root Project. */
  readonly parentId?: ProjectId
  readonly title: string
  /** Curated glyph key. */
  readonly glyph?: string
  /** Accent color as `#rrggbb`. */
  readonly color?: string
  readonly createdAt: string
  readonly updatedAt: string
}

/** One Workspace folder projected for browser consumers. */
export interface WorkspaceFolderView {
  readonly folderId: FolderId
  readonly workspaceId: WorkspaceId
  readonly parentId?: FolderId
  readonly title: string
  readonly glyph?: string
  readonly color?: string
  /** Sessions placed in this folder, in display order. */
  readonly sessionIds: readonly SessionId[]
  readonly createdAt: string
  readonly updatedAt: string
}

/** Organization metadata of one Workspace. */
export interface WorkspaceOrganizationView {
  readonly workspaceId: WorkspaceId
  readonly projectId?: ProjectId
  readonly glyph?: string
  readonly color?: string
}

/** Organization metadata of one Session. */
export interface SessionOrganizationView {
  readonly sessionId: SessionId
  /** Sidebar label the user typed, absent to keep the Session's own title. */
  readonly title?: string
  readonly glyph?: string
  readonly color?: string
}

/** Sidebar-label mutation for one Session. */
export interface SessionTitleRequest {
  readonly sessionId: SessionId
  /** New label; `null` restores the Session's own title. */
  readonly title: string | null
}

/** Complete organization state for the browser tree. */
export interface OrganizationSnapshot {
  readonly projects: readonly ProjectView[]
  readonly folders: readonly WorkspaceFolderView[]
  readonly workspaceMeta: readonly WorkspaceOrganizationView[]
  readonly sessionMeta: readonly SessionOrganizationView[]
}

/** New Project request. */
export interface ProjectCreateRequest {
  readonly title: string
  readonly parentId?: ProjectId
  readonly beforeProjectId?: ProjectId
}

/** One Project mutation target. */
export interface ProjectTargetRequest {
  readonly projectId: ProjectId
}

/** Project rename request. */
export interface ProjectRenameRequest extends ProjectTargetRequest {
  readonly title: string
}

/** Project reparent/reorder request. */
export interface ProjectMoveRequest extends ProjectTargetRequest {
  readonly parentId?: ProjectId
  readonly beforeProjectId?: ProjectId
}

/** Workspace-to-Project assignment request. */
export interface WorkspaceAssignProjectRequest {
  readonly workspaceId: WorkspaceId
  readonly projectId?: ProjectId
}

/** New folder request. */
export interface FolderCreateRequest {
  readonly workspaceId: WorkspaceId
  readonly title: string
  readonly parentId?: FolderId
  readonly beforeFolderId?: FolderId
}

/** One folder mutation target. */
export interface FolderTargetRequest {
  readonly folderId: FolderId
}

/** Folder rename request. */
export interface FolderRenameRequest extends FolderTargetRequest {
  readonly title: string
}

/** Folder reparent/reorder request. */
export interface FolderMoveRequest extends FolderTargetRequest {
  readonly parentId?: FolderId
  readonly beforeFolderId?: FolderId
}

/** Folder deletion request. */
export interface FolderDeleteRequest extends FolderTargetRequest {
  /** Delete the Sessions held by the folder and its descendants; false keeps their logs. */
  readonly deleteSessions?: boolean
}

/** Session placement request inside one Workspace. */
export interface SessionPlacementRequest {
  readonly workspaceId: WorkspaceId
  readonly sessionId: SessionId
  readonly folderId?: FolderId
}

/** Glyph and accent mutation request for any organizable node. */
export interface OrganizationGlyphRequest {
  readonly kind: 'project' | 'folder' | 'workspace' | 'session'
  readonly id: string
  /** Glyph key; `null` clears it. */
  readonly glyph?: string | null
  /** Accent color as `#rrggbb`; `null` clears it. */
  readonly color?: string | null
}
