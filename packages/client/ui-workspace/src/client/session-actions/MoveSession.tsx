/** "Move to folder" dialog for one Session of a Workspace. */
import { useCallback, useMemo, useState } from 'react'
import { Button, IconFolderCloseRegular, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { FolderId, OrganizationState, WorkspaceFolderView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { MoveSessionProps, MoveSessionRequest } from '../contract/slots.ts'
import browserCss from '../rows/WorkspaceBrowser.module.css'

/**
 * The `shell.overlay` entry: nothing while no move is pending. Choosing the
 * Workspace root or a folder files the Session and closes.
 * @param props - the request hook, its settlement, the placement write, and locale/hooks.
 * @returns the open dialog, or null.
 */
export function MoveSessionDialog({
  useMoveRequest, useOrganization, settleMoveSession, moveSession, t,
}: MoveSessionProps) {
  const request = useMoveRequest(pending => pending)
  if (request === null) return null
  return (
    <MoveForm
      key={`${request.workspaceId}:${request.sessionId}`}
      request={request}
      useOrganization={useOrganization ?? useEmptyOrganization}
      settleMoveSession={settleMoveSession}
      moveSession={moveSession}
      t={t}
    />
  )
}

/** Absent organization state for compositions that render the dialog without the service. */
const EMPTY_ORGANIZATION: OrganizationState = {
  organization: { projects: [], folders: [], workspaceMeta: [], sessionMeta: [] },
  state: 'loading',
  error: null,
}

/** Stable fallback hook for compositions without organization state. */
const useEmptyOrganization: NonNullable<MoveSessionProps['useOrganization']> =
  selector => selector(EMPTY_ORGANIZATION)

/** Order folders parent-first so the picker mirrors the sidebar tree. */
function flattenFolders(
  folders: readonly WorkspaceFolderView[], parentId?: FolderId, depth = 0,
): { folder: WorkspaceFolderView; depth: number }[] {
  return folders
    .filter(folder => folder.parentId === parentId)
    .flatMap(folder => [{ folder, depth }, ...flattenFolders(folders, folder.folderId, depth + 1)])
}

/** One pending request: grouping, error, and busy state die with it. */
function MoveForm({ request, useOrganization, settleMoveSession, moveSession, t }: Pick<MoveSessionProps,
  'settleMoveSession' | 'moveSession' | 't'> & {
    request: MoveSessionRequest
    useOrganization: NonNullable<MoveSessionProps['useOrganization']>
  }) {
  const organization = useOrganization(state => state.organization)
  const folders = useMemo(
    () => flattenFolders(organization.folders.filter(folder => folder.workspaceId === request.workspaceId)),
    [organization, request.workspaceId],
  )
  const [error, setError] = useState<string | null>(null)
  const place = useCallback((folderId?: FolderId): void => {
    setError(null)
    moveSession(request, folderId).then(() => { settleMoveSession() }).catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : String(reason))
    })
  }, [moveSession, request, settleMoveSession])
  return (
    <Modal open onClose={settleMoveSession} closeLabel={t('close')} title={t('move.title')} description={t('move.desc', { title: request.title })}
      footer={<Button variant="outline" onClick={settleMoveSession}>{t('cancel')}</Button>}>
      <div className={browserCss.moveList}>
        <button type="button" className={browserCss.moveOption} onClick={() => { place() }}>
          <IconFolderCloseRegular size={14} />
          {t('move.root')}
        </button>
        {folders.map(({ folder, depth }) => (
          <button
            key={folder.folderId}
            type="button"
            className={browserCss.moveOption}
            style={{ paddingLeft: `${12 + depth * 16}px` }}
            onClick={() => { place(folder.folderId) }}
          >
            <IconFolderCloseRegular size={14} />
            {folder.title}
          </button>
        ))}
      </div>
      {error !== null && <div className={browserCss.renameError} role="alert">{error}</div>}
    </Modal>
  )
}
