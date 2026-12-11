/** Permanent Session deletion confirmation, named after the row it removes. */
import { useCallback, useState } from 'react'
import { Button, IconTrashOutlineRegular, Modal, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  DeleteSessionInjected, SessionDeleteConfirmProps, SessionDeleteConfirmRequest, SessionRowActionProps,
} from '../contract/slots.ts'
import browserCss from '../rows/WorkspaceBrowser.module.css'
import css from '../rows/Rows.module.css'

/**
 * Hover button (order 300) asking for the row's permanent deletion. The button
 * only raises the confirmation, so a stray click can never delete a Session.
 * @param props - owner share, access Hook, and the delete share.
 * @returns the button, or null while the Session's access excludes deletion.
 */
export function DeleteSessionRowButton(props: SessionRowActionProps<DeleteSessionInjected>) {
  const { sessionId, displayTitle, requestSessionDelete, useSessionAccess, t } = props
  const allowed = useSessionAccess(sessionId, 'session/delete')
  if (!allowed) return null
  return (
    <Tooltip label={t('menu.deleteSession')} side="bottom" align="end" delayMs={500} portal>
      <button
        type="button"
        className={css.iconButton}
        aria-label={t('menu.deleteSession')}
        onClick={() => { requestSessionDelete(sessionId, displayTitle) }}
      >
        <IconTrashOutlineRegular size={14} />
      </button>
    </Tooltip>
  )
}

/**
 * The `shell.overlay` entry: nothing while no deletion is pending, otherwise
 * one dialog per request (keyed by the Session). Confirming deletes the stored
 * log; cancelling leaves the row in place.
 * @param props - the request hook, its settlement, the deletion hop, and the locale seat.
 * @returns the open dialog, or null.
 */
export function SessionDeleteConfirmDialog({
  useDeleteRequest, settleSessionDelete, deleteSession, t,
}: SessionDeleteConfirmProps) {
  const request = useDeleteRequest(pending => pending)
  if (request === null) return null
  return (
    <DeleteConfirmForm
      key={request.sessionId}
      request={request}
      deleteSession={deleteSession}
      onSettle={settleSessionDelete}
      t={t}
    />
  )
}

/** One request's dialog: in-flight and error state die with it. */
function DeleteConfirmForm({ request, deleteSession, onSettle, t }: {
  request: SessionDeleteConfirmRequest
  deleteSession: SessionDeleteConfirmProps['deleteSession']
  onSettle: () => void
  t: SessionDeleteConfirmProps['t']
}) {
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const close = useCallback((): void => {
    if (deleting) return
    onSettle()
  }, [deleting, onSettle])
  const confirm = useCallback((): void => {
    setDeleting(true)
    setError(null)
    deleteSession(request.sessionId).then(() => {
      setDeleting(false)
      onSettle()
    }).catch((reason: unknown) => {
      setDeleting(false)
      setError(reason instanceof Error ? reason.message : String(reason))
    })
  }, [deleteSession, onSettle, request.sessionId])
  return (
    <Modal
      open
      onClose={close}
      closeLabel={t('close')}
      title={t('delete.session.title')}
      description={t('delete.session.desc', { title: request.displayTitle })}
      footer={(
        <>
          <Button variant="outline" disabled={deleting} onClick={close}>{t('cancel')}</Button>
          <Button
            variant="outline"
            className={browserCss.deleteAction}
            disabled={deleting}
            onClick={confirm}
          >
            {t('delete.session.action')}
          </Button>
        </>
      )}
    >
      {deleting && <div className={browserCss.deleteStatus} role="status">{t('delete.session.pending')}</div>}
      {error !== null && <div className={browserCss.renameError} role="alert">{error}</div>}
    </Modal>
  )
}
