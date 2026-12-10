/** Curated glyph and accent-color editor for one organization node. */
import { useCallback, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { GlyphPickerProps, GlyphRequest } from '../contract/slots.ts'
import { GLYPH_COLORS, GLYPHS } from './glyphs.tsx'
import browserCss from '../rows/WorkspaceBrowser.module.css'

/**
 * The `shell.overlay` entry: nothing while no editor is requested, otherwise
 * one dialog per node. Each choice writes immediately; closing keeps the last
 * accepted value.
 * @param props - the request hook, its settlement, the metadata write, and the locale seat.
 * @returns the open dialog, or null.
 */
export function GlyphPicker({ useGlyphRequest, settleGlyph, setGlyph, t }: GlyphPickerProps) {
  const request = useGlyphRequest(pending => pending)
  if (request === null) return null
  return (
    <GlyphForm
      key={`${request.kind}:${request.id}`}
      request={request}
      settleGlyph={settleGlyph}
      setGlyph={setGlyph}
      t={t}
    />
  )
}

/** One request's dialog: local selection, in-flight state, and error live with it. */
function GlyphForm({ request, settleGlyph, setGlyph, t }: {
  request: GlyphRequest
  settleGlyph: GlyphPickerProps['settleGlyph']
  setGlyph: GlyphPickerProps['setGlyph']
  t: GlyphPickerProps['t']
}) {
  const [glyph, setLocalGlyph] = useState<string | undefined>(request.glyph)
  const [color, setLocalColor] = useState<string | undefined>(request.color)
  const [error, setError] = useState<string | null>(null)
  const write = useCallback((patch: { readonly glyph?: string | null; readonly color?: string | null }): void => {
    setError(null)
    setGlyph(request, patch).catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : String(reason))
    })
  }, [request, setGlyph])
  const pickGlyph = useCallback((key: string): void => {
    const next = key === '' || glyph === key ? undefined : key
    setLocalGlyph(next)
    write({ glyph: next ?? null })
  }, [glyph, write])
  const pickColor = useCallback((value: string): void => {
    const next = value === '' || color === value ? undefined : value
    setLocalColor(next)
    write({ color: next ?? null })
  }, [color, write])
  return (
    <Modal
      open
      onClose={settleGlyph}
      closeLabel={t('close')}
      title={t('glyph.title')}
      description={t('glyph.desc', { name: request.title })}
      footer={<Button variant="outline" onClick={settleGlyph}>{t('close')}</Button>}
    >
      <div className={browserCss.glyphSection} role="group" aria-label={t('glyph.icon')}>
        <span className={browserCss.glyphSectionLabel}>{t('glyph.icon')}</span>
        <div className={browserCss.glyphGrid}>
          <button
            type="button"
            className={browserCss.glyphOption}
            aria-pressed={glyph === undefined}
            onClick={() => { pickGlyph('') }}
          >
            {t('glyph.none')}
          </button>
          {GLYPHS.map(({ key, labelKey, Icon }) => (
            <button
              key={key}
              type="button"
              className={browserCss.glyphOption}
              aria-label={t(labelKey)}
              title={t(labelKey)}
              aria-pressed={glyph === key}
              onClick={() => { pickGlyph(key) }}
            >
              <Icon size={16} />
            </button>
          ))}
        </div>
      </div>
      <div className={browserCss.glyphSection} role="group" aria-label={t('glyph.color')}>
        <span className={browserCss.glyphSectionLabel}>{t('glyph.color')}</span>
        <div className={browserCss.glyphGrid}>
          <button
            type="button"
            className={browserCss.glyphOption}
            aria-pressed={color === undefined}
            onClick={() => { pickColor('') }}
          >
            {t('glyph.default')}
          </button>
          {GLYPH_COLORS.map(value => (
            <button
              key={value}
              type="button"
              className={browserCss.colorSwatch}
              style={{ background: value }}
              aria-label={value}
              aria-pressed={color === value}
              onClick={() => { pickColor(value) }}
            />
          ))}
        </div>
      </div>
      {error !== null && <div className={browserCss.renameError} role="alert">{error}</div>}
    </Modal>
  )
}
