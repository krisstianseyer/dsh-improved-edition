/** Workspace folder tree: nested folder rows with their Session members. */

import { useCallback, useMemo, useState, type DragEvent, type ReactNode } from 'react'
import {
  Button, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconEditOutlineRegular,
  IconFolderCloseRegular, IconFolderOpenOutlineRegular, IconPlusOutlineRegular, IconSparkleRegular,
  IconTrashOutlineRegular, Modal,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  FolderId, OrganizationSnapshot, WorkspaceFolderView, WorkspaceId,
} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionDragType, WorkspaceBrowserProps } from '../contract/slots.ts'
import type { SessionNode } from '../tree.ts'
import { GlyphMark } from '../session-actions/glyphs.tsx'
import css from './FolderRows.module.css'

const SESSION_DRAG_TYPE: SessionDragType = 'application/x-dsh-session'

interface FolderRowsProps {
  readonly workspaceId: WorkspaceId
  readonly folders: readonly WorkspaceFolderView[]
  readonly organization: OrganizationSnapshot
  readonly sessionsById: ReadonlyMap<SessionId, SessionNode>
  readonly renderSession: (node: SessionNode) => ReactNode
  readonly fileSession: (workspaceId: WorkspaceId, sessionId: SessionId, folderId?: FolderId) => Promise<void>
  readonly createFolder: (workspaceId: WorkspaceId, title: string, parentId?: FolderId) => Promise<void>
  readonly renameFolder: (folderId: FolderId, title: string) => Promise<void>
  readonly deleteFolder: (folderId: FolderId) => Promise<void>
  readonly customizeFolder: (folder: WorkspaceFolderView) => void
  readonly t: WorkspaceBrowserProps['t']
}

interface TreeNode {
  readonly folder: WorkspaceFolderView
  readonly children: TreeNode[]
}

function buildTree(folders: readonly WorkspaceFolderView[]): TreeNode[] {
  const nodes = new Map<string, TreeNode>()
  for (const folder of folders) nodes.set(folder.folderId, { folder, children: [] })
  const roots: TreeNode[] = []
  for (const node of nodes.values()) {
    const parent = node.folder.parentId === undefined ? undefined : nodes.get(node.folder.parentId)
    if (parent === undefined) roots.push(node)
    else parent.children.push(node)
  }
  return roots
}

interface FolderRenameInputProps {
  readonly title: string
  readonly depth: number
  readonly onCommit: (title: string) => void
  readonly onCancel: () => void
  readonly t: FolderRowsProps['t']
}

function FolderRenameInput({ title, depth, onCommit, onCancel, t }: FolderRenameInputProps) {
  const [value, setValue] = useState(title)
  return (
    <form
      className={css.createRow}
      style={{ paddingLeft: `${depth * 14 + 24}px` }}
      onSubmit={(event) => {
        event.preventDefault()
        const next = value.trim()
        if (next === '') return
        onCommit(next)
      }}
    >
      <input
        className={css.createInput}
        autoFocus
        value={value}
        aria-label={t('folders.renameField')}
        onChange={(event) => { setValue(event.target.value) }}
        onKeyDown={(event) => { if (event.key === 'Escape') onCancel() }}
        onBlur={() => { onCancel() }}
      />
    </form>
  )
}

interface FolderCreateInputProps {
  readonly parentId?: FolderId
  readonly depth: number
  readonly onCreate: (title: string, parentId?: FolderId) => void
  readonly t: FolderRowsProps['t']
}

function FolderCreateInput({ parentId, depth, onCreate, t }: FolderCreateInputProps) {
  const [value, setValue] = useState('')
  return (
    <form
      className={css.createRow}
      style={{ paddingLeft: `${depth * 14 + 24}px` }}
      onSubmit={(event) => {
        event.preventDefault()
        const title = value.trim()
        if (title === '') return
        onCreate(title, parentId)
        setValue('')
      }}
    >
      <input
        className={css.createInput}
        autoFocus
        value={value}
        placeholder={t('folders.name')}
        aria-label={t('folders.name')}
        onChange={(event) => { setValue(event.target.value) }}
      />
    </form>
  )
}

/**
 * Render the folder tree of one Workspace.
 * @param props - folders, Session rows, placement and creation callbacks.
 * @returns the folder rows.
 */
export function FolderRows({
  workspaceId, folders, sessionsById, renderSession, fileSession, createFolder, renameFolder, deleteFolder,
  customizeFolder, t,
}: FolderRowsProps) {
  const tree = useMemo(() => buildTree(folders), [folders])
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [creating, setCreating] = useState<string | null>(null)
  const [dropping, setDropping] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<WorkspaceFolderView | null>(null)
  const [deleting, setDeleting] = useState<WorkspaceFolderView | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  // Declared above the empty-state return so both branches run the same hooks.
  const closeDelete = useCallback((): void => { setDeleting(null) }, [])
  const confirmDelete = useCallback((): void => {
    if (deleting === null) return
    const target = deleting
    void deleteFolder(target.folderId).then(() => { setDeleting(null) }).catch((reason: unknown) => {
      setDeleteError(reason instanceof Error ? reason.message : String(reason))
    })
  }, [deleteFolder, deleting])
  if (tree.length === 0 && creating === null) {
    return (
      <button
        type="button"
        className={css.addRoot}
        onClick={() => { setCreating('') }}
      >
        <IconPlusOutlineRegular size={12} />
        {t('folders.add')}
      </button>
    )
  }
  const toggle = (id: string): void => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const onDrop = (event: DragEvent, folderId: FolderId): void => {
    event.preventDefault()
    event.stopPropagation()
    setDropping(null)
    const sessionId = event.dataTransfer.getData(SESSION_DRAG_TYPE)
    if (sessionId === '') return
    void fileSession(workspaceId, sessionId as SessionId, folderId)
  }
  // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- consumed by the inline folder-name form.
  const createChild = (title: string, parentId?: FolderId): void => {
    setCreating(null)
    void createFolder(workspaceId, title, parentId)
  }
  // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- consumed by the inline folder-name form.
  const createRoot = (title: string): void => {
    setCreating(null)
    void createFolder(workspaceId, title)
  }
  const renderNode = (node: TreeNode, depth: number): ReactNode => {
    const { folder } = node
    const expanded = !collapsed.has(folder.folderId)
    if (renaming?.folderId === folder.folderId) {
      return (
        <div key={folder.folderId} className={css.node}>
          <FolderRenameInput
            title={folder.title}
            depth={depth}
            // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- consumed by the inline folder editor.
            onCommit={(title) => {
              setRenaming(null)
              if (title !== folder.title) void renameFolder(folder.folderId, title)
            }}
            // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- consumed by the inline folder editor.
            onCancel={() => { setRenaming(null) }}
            t={t}
          />
        </div>
      )
    }
    const members = folder.sessionIds.flatMap((id) => {
      const session = sessionsById.get(id)
      return session === undefined ? [] : [session]
    })
    return (
      <div key={folder.folderId} className={css.node}>
        <div
          className={css.folderRow}
          style={{ paddingLeft: `${depth * 14 + 6}px` }}
          data-folder-id={folder.folderId}
          data-drop={dropping === folder.folderId || undefined}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes(SESSION_DRAG_TYPE)) return
            event.preventDefault()
            event.stopPropagation()
            event.dataTransfer.dropEffect = 'move'
            setDropping(folder.folderId)
          }}
          onDragLeave={() => { setDropping(current => current === folder.folderId ? null : current) }}
          onDrop={(event) => { onDrop(event, folder.folderId) }}
        >
          <button
            type="button"
            className={css.chevron}
            aria-label={expanded ? t('folders.collapse') : t('folders.expand')}
            aria-expanded={expanded}
            onClick={() => { toggle(folder.folderId) }}
          >
            {expanded ? <IconChevronDownOutlineRegular size={10} /> : <IconChevronRightOutlineRegular size={10} />}
          </button>
          <span className={css.folderIcon} style={folder.color === undefined ? undefined : { color: folder.color }}>
            <GlyphMark
              glyph={folder.glyph}
              color={folder.color}
              size={14}
              fallback={expanded ? <IconFolderOpenOutlineRegular size={14} /> : <IconFolderCloseRegular size={14} />}
            />
          </span>
          <span className={css.folderTitle} onDoubleClick={() => { setRenaming(folder) }}>{folder.title}</span>
          <span className={css.count}>{members.length}</span>
          <button
            type="button"
            className={css.addSub}
            aria-label={t('folders.rename')}
            title={t('folders.rename')}
            onClick={() => { setRenaming(folder) }}
          >
            <IconEditOutlineRegular size={11} />
          </button>
          <button
            type="button"
            className={css.addSub}
            aria-label={t('glyph.title')}
            title={t('glyph.title')}
            onClick={() => { customizeFolder(folder) }}
          >
            <IconSparkleRegular size={11} />
          </button>
          <button
            type="button"
            className={css.addSub}
            aria-label={t('folders.addSub')}
            title={t('folders.addSub')}
            onClick={() => { setCreating(folder.folderId) }}
          >
            <IconPlusOutlineRegular size={11} />
          </button>
          <button
            type="button"
            className={css.addSub}
            aria-label={t('folders.delete')}
            title={t('folders.delete')}
            onClick={() => { setDeleting(folder); setDeleteError(null) }}
          >
            <IconTrashOutlineRegular size={11} />
          </button>
        </div>
        {expanded && (
          <div role="group">
            {node.children.map(child => renderNode(child, depth + 1))}
            {creating === folder.folderId && (
              <FolderCreateInput
                parentId={folder.folderId}
                depth={depth + 1}
                onCreate={createChild}
                t={t}
              />
            )}
            {members.map(session => (
              <div key={session.id} className={css.sessionSlot} style={{ paddingLeft: `${depth * 14 + 14}px` }}>
                {renderSession(session)}
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }
  return (
    <div className={css.tree}>
      {tree.map(node => renderNode(node, 0))}
      {creating === '' && (
        <FolderCreateInput
          onCreate={createRoot}
          depth={0}
          t={t}
        />
      )}
      <button
        type="button"
        className={css.addRoot}
        onClick={() => { setCreating('') }}
      >
        <IconPlusOutlineRegular size={12} />
        {t('folders.add')}
      </button>
      {deleting !== null && (
        <Modal
          open
          onClose={closeDelete}
          closeLabel={t('close')}
          title={t('folders.delete')}
          description={t('folders.deleteConfirm', { name: deleting.title })}
          footer={(
            <>
              <Button variant="outline" onClick={closeDelete}>{t('cancel')}</Button>
              <Button variant="outline" onClick={confirmDelete}>
                {t('folders.delete')}
              </Button>
            </>
          )}
        >
          {deleteError !== null && <div role="alert">{deleteError}</div>}
        </Modal>
      )}
    </div>
  )
}

export type { FolderRowsProps }
