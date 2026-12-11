/** Durable organization domain: Projects, Workspace folders, and node glyphs. */

import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type {
  FolderRecord,
  OrganizationGlobalState,
  ProjectRecord,
  SessionOrganizationMeta,
  WorkspaceOrganizationMeta,
} from './types.ts'

const titleSchema = z.string().trim().min(1).max(120)
const glyphSchema = z.string().min(1).max(64)
const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Expected #rrggbb')
const instantSchema = z.iso.datetime({ precision: 3 })
const idSchema = z.string().min(1)

const projectSchema = z.object({
  title: titleSchema,
  parentId: idSchema.optional(),
  glyph: glyphSchema.optional(),
  color: colorSchema.optional(),
  createdAt: instantSchema,
  updatedAt: instantSchema,
}).strict() satisfies z.ZodType<ProjectRecord>

const folderSchema = z.object({
  workspaceId: idSchema,
  title: titleSchema,
  parentId: idSchema.optional(),
  glyph: glyphSchema.optional(),
  color: colorSchema.optional(),
  sessionIds: z.array(idSchema),
  createdAt: instantSchema,
  updatedAt: instantSchema,
}).strict() satisfies z.ZodType<FolderRecord>

const workspaceMetaSchema = z.object({
  projectId: idSchema.optional(),
  glyph: glyphSchema.optional(),
  color: colorSchema.optional(),
}).strict() satisfies z.ZodType<WorkspaceOrganizationMeta>

const sessionMetaSchema = z.object({
  title: titleSchema.optional(),
  glyph: glyphSchema.optional(),
  color: colorSchema.optional(),
}).strict() satisfies z.ZodType<SessionOrganizationMeta>

const globalSchema = z.object({
  projectIds: z.array(idSchema),
  folderIds: z.array(idSchema),
}).strict() satisfies z.ZodType<OrganizationGlobalState>

/** Authoritative organization domain; records are authoritative, so a bad row fails the open. */
export const organizationDomain = defineDomain({
  name: 'organization',
  version: 1,
  global: {
    schema: globalSchema,
    initial: { projectIds: [], folderIds: [] },
  },
  tables: {
    projects: domainTable<string, ProjectRecord>(projectSchema),
    folders: domainTable<string, FolderRecord>(folderSchema),
    workspace_meta: domainTable<string, WorkspaceOrganizationMeta>(workspaceMetaSchema),
    session_meta: domainTable<string, SessionOrganizationMeta>(sessionMetaSchema),
  },
})
