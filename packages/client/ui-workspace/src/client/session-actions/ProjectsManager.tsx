/** Projects manager: create, rename, delete, group Workspaces, and edit project glyphs. */
/* oxlint-disable react-perf/jsx-no-new-function-as-prop -- each project row binds handlers to its own id and local dialog state. */
import { useCallback, useState } from 'react'
import {
  IconEditOutlineRegular, IconFolderCloseRegular, IconSparkleRegular, IconTrashOutlineRegular, Modal,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ProjectView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { ProjectsManagerProps } from '../contract/slots.ts'
import { GlyphMark } from './glyphs.tsx'
import browserCss from '../rows/WorkspaceBrowser.module.css'

/**
 * The `shell.overlay` entry: nothing while the manager is closed. Projects are
 * organizational only; deleting one ungroups its Workspaces.
 * @param props - the open request, organization and Workspace hooks, commands, and locale seat.
 * @returns the open dialog, or null.
 */
export function ProjectsManager({
  useProjectsOpen, useOrganization, useWorkspaces, closeProjects,
  createProject, renameProject, deleteProject, assignWorkspace, customizeProject, t,
}: ProjectsManagerProps) {
  const open = useProjectsOpen(value => value)
  if (!open) return null
  return (
    <ProjectsForm
      useOrganization={useOrganization}
      useWorkspaces={useWorkspaces}
      closeProjects={closeProjects}
      createProject={createProject}
      renameProject={renameProject}
      deleteProject={deleteProject}
      assignWorkspace={assignWorkspace}
      customizeProject={customizeProject}
      t={t}
    />
  )
}

/** One manager instance: drafts, editing, and errors die with the dialog. */
function ProjectsForm({
  useOrganization, useWorkspaces, closeProjects, createProject, renameProject, deleteProject,
  assignWorkspace, customizeProject, t,
}: Pick<ProjectsManagerProps,
  'useWorkspaces' | 'closeProjects' | 'createProject' | 'renameProject' | 'deleteProject' | 'assignWorkspace'
  | 'customizeProject' | 't'
> & {
  useOrganization: NonNullable<ProjectsManagerProps['useOrganization']>
}) {
  const organization = useOrganization(state => state).organization
  const workspaces = useWorkspaces(state => state.items)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState<{ readonly id: string; readonly title: string } | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const run = useCallback((operation: Promise<void>): void => {
    setError(null)
    operation.catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : String(reason))
    })
  }, [])
  const submit = useCallback((): void => {
    const title = draft.trim()
    if (title === '') return
    run(createProject(title))
    setDraft('')
  }, [createProject, draft, run])
  const projectOf = (workspaceId: string): string => organization.workspaceMeta
    .find(meta => meta.workspaceId === workspaceId)?.projectId ?? ''
  return (
    <Modal
      open
      onClose={closeProjects}
      closeLabel={t('close')}
      title={t('projects.title')}
      description={t('projects.desc')}
    >
      <form
        className={browserCss.projectCreate}
        onSubmit={(event) => { event.preventDefault(); submit() }}
      >
        <input
          className={browserCss.projectInput}
          aria-label={t('projects.name')}
          placeholder={t('projects.name')}
          value={draft}
          onChange={(event) => { setDraft(event.target.value) }}
        />
        <button type="submit" className={browserCss.filterChip} disabled={draft.trim() === ''}>
          {t('projects.add')}
        </button>
      </form>
      {organization.projects.length === 0 && <div className={browserCss.projectEmpty}>{t('projects.empty')}</div>}
      <ul className={browserCss.projectList}>
        {organization.projects.map(project => (
          <ProjectRow
            key={project.projectId}
            project={project}
            editing={editing?.id === project.projectId ? editing : null}
            confirming={confirming === project.projectId}
            onStartRename={(title) => { setEditing({ id: project.projectId, title }) }}
            onDraftChange={(title) => { setEditing({ id: project.projectId, title }) }}
            onCommitRename={() => {
              if (editing === null) return
              const title = editing.title.trim()
              if (title !== '' && title !== project.title) run(renameProject(project.projectId, title))
              setEditing(null)
            }}
            onCancelRename={() => { setEditing(null) }}
            onConfirmDelete={() => { setConfirming(project.projectId) }}
            onDelete={() => {
              setConfirming(null)
              run(deleteProject(project.projectId))
            }}
            onCustomize={() => { customizeProject(project) }}
            t={t}
          />
        ))}
      </ul>
      <div className={browserCss.projectSection}>
        <span className={browserCss.glyphSectionLabel}>{t('projects.workspaces')}</span>
        {workspaces.map(workspace => (
          <label key={workspace.workspaceId} className={browserCss.projectWorkspace}>
            <span className={browserCss.projectWorkspaceTitle}>{workspace.title}</span>
            <select
              className={browserCss.projectInput}
              aria-label={t('projects.group', { name: workspace.title })}
              value={projectOf(workspace.workspaceId)}
              onChange={(event) => {
                const projectId = event.target.value
                run(assignWorkspace(workspace.workspaceId,
                  projectId === '' ? undefined : projectId as ProjectView['projectId']))
              }}
            >
              <option value="">{t('projects.none')}</option>
              {organization.projects.map(project => (
                <option key={project.projectId} value={project.projectId}>{project.title}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {error !== null && <div className={browserCss.renameError} role="alert">{error}</div>}
    </Modal>
  )
}

/** One project row: glyph, title, and its inline rename, appearance, and delete controls. */
function ProjectRow({
  project, editing, confirming, onStartRename, onDraftChange, onCommitRename, onCancelRename,
  onConfirmDelete, onDelete, onCustomize, t,
}: {
  project: ProjectView
  editing: { readonly id: string; readonly title: string } | null
  confirming: boolean
  onStartRename: (title: string) => void
  onDraftChange: (title: string) => void
  onCommitRename: () => void
  onCancelRename: () => void
  onConfirmDelete: () => void
  onDelete: () => void
  onCustomize: () => void
  t: ProjectsManagerProps['t']
}) {
  return (
    <li className={browserCss.projectRow}>
      <span className={browserCss.projectGlyph} style={project.color === undefined ? undefined : { color: project.color }}>
        <GlyphMark glyph={project.glyph} color={project.color} size={15} fallback={<IconFolderCloseRegular size={15} />} />
      </span>
      {editing === null
        ? <span className={browserCss.projectTitle}>{project.title}</span>
        : (
          <input
            className={browserCss.projectInput}
            aria-label={t('projects.rename')}
            autoFocus
            value={editing.title}
            onChange={(event) => { onDraftChange(event.target.value) }}
            onBlur={onCommitRename}
            onKeyDown={(event) => {
              if (event.key === 'Enter') onCommitRename()
              else if (event.key === 'Escape') onCancelRename()
            }}
          />
        )}
      <button type="button" className={browserCss.glyphOption} aria-label={t('glyph.title')} onClick={onCustomize}>
        <IconSparkleRegular size={13} />
      </button>
      <button type="button" className={browserCss.glyphOption} aria-label={t('projects.rename')} onClick={() => { onStartRename(project.title) }}>
        <IconEditOutlineRegular size={13} />
      </button>
      <button
        type="button"
        className={browserCss.glyphOption}
        aria-label={confirming ? t('projects.removeConfirm') : t('projects.remove')}
        onClick={confirming ? onDelete : onConfirmDelete}
      >
        {confirming ? t('projects.removeConfirm') : <IconTrashOutlineRegular size={13} />}
      </button>
    </li>
  )
}
