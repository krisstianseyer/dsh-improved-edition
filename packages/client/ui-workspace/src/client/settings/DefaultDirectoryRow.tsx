/**
 * Settings row for the directory new Workspaces start in. The last folder
 * picked in the add flow overrides this default until the setting changes.
 */
import { useCallback, useState, type ChangeEvent, type FocusEvent, type KeyboardEvent } from 'react'
import { Input } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { createWorkspaceViewStore } from '../stores.ts'
import css from './DefaultDirectoryRow.module.css'

/** Composed props of the General-settings row backed by the workspace viewing store. */
export type DefaultDirectoryRowProps =
  PropsRuntime<'settings.general.item'>
  & PropsStore<ReturnType<typeof createWorkspaceViewStore>>
  & PropsLocale<'workspace'>

/**
 * Render the default-directory row.
 * @param props - locale seat, the shared viewing store, and its actions.
 * @returns the row element tree.
 */
export function DefaultDirectoryRow({ t, useStore, actions }: DefaultDirectoryRowProps) {
  const stored = useStore(state => state.defaultDirectory ?? '')
  const last = useStore(state => state.lastDirectory)
  const [draft, setDraft] = useState(stored)
  const commit = useCallback((input: HTMLInputElement): void => {
    const path = input.value.trim()
    actions.setDefaultDirectory(path === '' ? undefined : path)
    // A changed default retires the previous override, so the next dialog follows the setting.
    actions.setLastDirectory(undefined)
    setDraft(path)
  }, [actions])
  const onBlur = useCallback((event: FocusEvent<HTMLInputElement>): void => { commit(event.currentTarget) }, [commit])
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLInputElement>): void => {
    // oxlint-disable-next-line typescript/no-deprecated -- Some IMEs report composition only through keyCode 229.
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    if (event.key === 'Enter') event.currentTarget.blur()
  }, [])
  const onChange = useCallback((event: ChangeEvent<HTMLInputElement>): void => {
    setDraft(event.currentTarget.value)
  }, [])
  return (
    <div className={css.row}>
      <div className={css.text}>
        <div className={css.title}>{t('settings.defaultDir.title')}</div>
        <div className={css.desc}>{t('settings.defaultDir.desc')}</div>
      </div>
      <div className={css.controls}>
        <Input
          className={css.field as string}
          value={draft}
          placeholder={t('settings.defaultDir.placeholder')}
          aria-label={t('settings.defaultDir.title')}
          spellCheck={false}
          autoComplete="off"
          onChange={onChange}
          onBlur={onBlur}
          onKeyDown={onKeyDown}
        />
        {last !== undefined && (
          <div className={css.last}>
            <span>{t('settings.defaultDir.last', { path: last })}</span>
            <button
              type="button"
              className={css.reset}
              onClick={() => { actions.setLastDirectory(undefined) }}
            >
              {t('settings.defaultDir.reset')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
