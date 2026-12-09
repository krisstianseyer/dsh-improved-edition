/**
 * Accent color row registered into the General section item slot: preset
 * swatches plus a custom hexadecimal field. Selection follows the persisted
 * accent, never a click echo; every accepted change writes through the theme
 * service, which restacks the brand-token override layer.
 */
import { useCallback, useState, type ChangeEvent, type CSSProperties, type FocusEvent, type KeyboardEvent } from 'react'
import clsx from 'clsx'
import { Input } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ACCENT_PRESETS, parseAccentColor } from '../accent.ts'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { createAccentRowStore } from './settings-store.ts'
import rowCss from './FontSizeRow.module.css'
import css from './AccentRow.module.css'

/** Injected business face: the accent write (t rides the standard locale seat). */
export interface AccentRowInjected {
  /** Change the brand accent (normalized and validated by the theme service). */
  setAccentColor: (value: string) => void
}

/** Full component props: runtime share + store share + locale seat + injected face. */
export type AccentRowComponentProps =
  PropsRuntime<'settings.general.item'> & PropsStore<ReturnType<typeof createAccentRowStore>>
  & PropsLocale<'settings.theme'> & AccentRowInjected

/**
 * Render the custom hexadecimal field. Remounted whenever the persisted accent
 * changes so the draft starts from the accepted value.
 * @param props - locale seat, accepted accent, and the accent write.
 * @returns the field and its validation message.
 */
function CustomAccentField({ t, accent, setAccentColor }: Pick<AccentRowComponentProps, 't' | 'setAccentColor'> & {
  readonly accent: string
}) {
  const [draft, setDraft] = useState(accent)
  const [invalid, setInvalid] = useState(false)
  const commit = useCallback((input: HTMLInputElement): void => {
    const parsed = parseAccentColor(input.value)
    if (parsed === undefined) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    setAccentColor(parsed)
  }, [setAccentColor])
  const onBlur = useCallback((event: FocusEvent<HTMLInputElement>): void => { commit(event.currentTarget) }, [commit])
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLInputElement>): void => {
    // oxlint-disable-next-line typescript/no-deprecated -- Some IMEs report composition only through keyCode 229.
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    if (event.key === 'Enter') event.currentTarget.blur()
  }, [])
  const onChange = useCallback((event: ChangeEvent<HTMLInputElement>): void => {
    setDraft(event.currentTarget.value)
    setInvalid(false)
  }, [])
  return (
    <div className={css.custom}>
      <Input
        className={css.field as string}
        value={draft}
        placeholder={t('accent.customPlaceholder')}
        aria-label={t('accent.customLabel')}
        aria-invalid={invalid || undefined}
        spellCheck={false}
        autoComplete="off"
        maxLength={7}
        onChange={onChange}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
      />
      {invalid && <span className={css.error} role="alert">{t('accent.invalid')}</span>}
    </div>
  )
}

/**
 * Render the accent row.
 * @param props - composed slot props.
 * @returns the row element tree.
 */
export function AccentRow({ t, setAccentColor, useStore }: AccentRowComponentProps) {
  const accent = useStore(s => s.accent)
  return (
    <div className={clsx(rowCss.row, rowCss.stacked)}>
      <div className={rowCss.rowText}>
        <div className={rowCss.title}>{t('accent.title')}</div>
        <div className={rowCss.desc}>{t('accent.description')}</div>
      </div>
      <div className={css.controls}>
        <div className={css.swatches} role="group" aria-label={t('accent.title')}>
          {ACCENT_PRESETS.map(preset => (
            <button
              key={preset}
              type="button"
              className={clsx(css.swatch, accent === preset && css.selected)}
              style={{ '--accent-swatch': preset } as CSSProperties}
              aria-label={t('accent.preset', { color: preset })}
              aria-pressed={accent === preset}
              onClick={() => { setAccentColor(preset) }}
            />
          ))}
        </div>
        <CustomAccentField key={accent} t={t} accent={accent} setAccentColor={setAccentColor} />
      </div>
    </div>
  )
}
