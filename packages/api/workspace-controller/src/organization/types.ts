/**
 * Durable organization records layered over Workspaces: Projects (nestable
 * groups above Workspaces), per-Workspace Session folders, and the glyph/accent
 * metadata shared by every tree node. Records never own Session logs or
 * workspace registrations; they reference existing identities.
 */

/** Node kinds that can carry a curated glyph and accent color. */
export type OrganizableKind = 'project' | 'folder' | 'workspace' | 'session'

/** One Project: a nested, label-only container above Workspaces. */
export interface ProjectRecord {
  /** Display title, non-blank. */
  readonly title: string
  /** Parent Project, absent for a root Project. */
  readonly parentId?: string | undefined
  /** Curated glyph key, absent for the default. */
  readonly glyph?: string | undefined
  /** Accent color as `#rrggbb`, absent for the default. */
  readonly color?: string | undefined
  /** ISO-8601 creation instant, stamped once. */
  readonly createdAt: string
  /** ISO-8601 instant of the last durable mutation. */
  readonly updatedAt: string
}

/** One folder inside a Workspace; folders nest and own a Session member list. */
export interface FolderRecord {
  /** Owning Workspace id. */
  readonly workspaceId: string
  /** Display title, non-blank. */
  readonly title: string
  /** Parent folder, absent for a folder directly under the Workspace. */
  readonly parentId?: string | undefined
  /** Curated glyph key, absent for the default. */
  readonly glyph?: string | undefined
  /** Accent color as `#rrggbb`, absent for the default. */
  readonly color?: string | undefined
  /** Sessions placed in this folder, in display order. */
  readonly sessionIds: readonly string[]
  /** ISO-8601 creation instant, stamped once. */
  readonly createdAt: string
  /** ISO-8601 instant of the last durable mutation. */
  readonly updatedAt: string
}

/** Organization metadata attached to one Workspace. */
export interface WorkspaceOrganizationMeta {
  /** Project that currently groups this Workspace, absent when ungrouped. */
  readonly projectId?: string | undefined
  /** Curated glyph key, absent for the default. */
  readonly glyph?: string | undefined
  /** Accent color as `#rrggbb`, absent for the default. */
  readonly color?: string | undefined
}

/** Organization metadata attached to one Session. */
export interface SessionOrganizationMeta {
  /** Sidebar label the user typed, absent to keep the Session's own title. */
  readonly title?: string | undefined
  /** Curated glyph key, absent for the default. */
  readonly glyph?: string | undefined
  /** Accent color as `#rrggbb`, absent for the default. */
  readonly color?: string | undefined
}

/** Durable global slot: display orders for Projects and folders. */
export interface OrganizationGlobalState {
  /** Project display order; ids absent from a table are pruned by mutations. */
  readonly projectIds: readonly string[]
  /** Folder display order across all Workspaces. */
  readonly folderIds: readonly string[]
}
