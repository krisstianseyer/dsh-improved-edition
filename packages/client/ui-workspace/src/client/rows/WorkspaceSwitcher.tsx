/** Top-of-sidebar workspace dropdown grouped by Project. */

import type { OrganizationSnapshot, WorkspaceId, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { WorkspaceBrowserProps } from '../contract/slots.ts'
import css from './WorkspaceSwitcher.module.css'

interface Props {
  readonly workspaces: readonly WorkspaceView[]
  readonly organization: OrganizationSnapshot
  readonly activeId: WorkspaceId | undefined
  readonly onSelect: (workspaceId: WorkspaceId) => void
  readonly t: WorkspaceBrowserProps['t']
}

interface OptionGroup {
  readonly key: string
  readonly label: string
  readonly workspaces: WorkspaceView[]
}

function projectLabel(
  projectId: string,
  titles: ReadonlyMap<string, string>,
  parents: ReadonlyMap<string, string | undefined>,
): string {
  const parts: string[] = []
  const seen = new Set<string>()
  let cursor: string | undefined = projectId
  while (cursor !== undefined && !seen.has(cursor)) {
    seen.add(cursor)
    parts.unshift(titles.get(cursor) ?? '')
    cursor = parents.get(cursor)
  }
  return parts.filter(part => part !== '').join(' / ')
}

/**
 * Group the Workspaces by their assigned Project, preserving Project order and
 * leaving ungrouped Workspaces last.
 * @param workspaces - Workspaces in display order.
 * @param organization - Project assignments and titles.
 * @param ungroupedLabel - localized label for Workspaces without a Project.
 * @returns Project groups in display order.
 */
export function groupWorkspaces(
  workspaces: readonly WorkspaceView[],
  organization: OrganizationSnapshot,
  ungroupedLabel: string,
): OptionGroup[] {
  const titles = new Map(organization.projects.map(project => [project.projectId as string, project.title]))
  const parents = new Map(organization.projects.map(project => [project.projectId as string, project.parentId as string | undefined]))
  const byProject = new Map<string, WorkspaceView[]>()
  const ungrouped: WorkspaceView[] = []
  const assigned = new Map(organization.workspaceMeta.map(meta => [meta.workspaceId as string, meta.projectId as string | undefined]))
  for (const workspace of workspaces) {
    const projectId = assigned.get(workspace.workspaceId)
    if (projectId === undefined) {
      ungrouped.push(workspace)
      continue
    }
    const bucket = byProject.get(projectId) ?? []
    bucket.push(workspace)
    byProject.set(projectId, bucket)
  }
  const groups: OptionGroup[] = []
  for (const project of organization.projects) {
    const members = byProject.get(project.projectId)
    if (members === undefined || members.length === 0) continue
    groups.push({
      key: project.projectId,
      label: projectLabel(project.projectId, titles, parents),
      workspaces: members,
    })
  }
  if (ungrouped.length > 0) groups.push({ key: '', label: ungroupedLabel, workspaces: ungrouped })
  return groups
}

/**
 * Render the workspace dropdown.
 * @param props - Workspaces, organization state, selection, and locale seat.
 * @returns the dropdown bar.
 */
export function WorkspaceSwitcher({ workspaces, organization, activeId, onSelect, t }: Props) {
  const groups = groupWorkspaces(workspaces, organization, t('switcher.ungrouped'))
  const selected = activeId ?? workspaces[0]?.workspaceId
  if (workspaces.length === 0) return null
  return (
    <div className={css.bar}>
      <select
        className={css.select}
        aria-label={t('section.workspaces')}
        value={selected ?? ''}
        onChange={(event) => {
          const next = workspaces.find(workspace => workspace.workspaceId === event.target.value)
          if (next !== undefined) onSelect(next.workspaceId)
        }}
      >
        {groups.map(group => (
          <optgroup key={group.key} label={group.label}>
            {group.workspaces.map(workspace => (
              <option key={workspace.workspaceId} value={workspace.workspaceId}>{workspace.title}</option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  )
}
