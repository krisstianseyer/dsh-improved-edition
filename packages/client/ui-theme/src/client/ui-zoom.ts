/**
 * Ctrl+wheel UI zoom: scales the whole document, remembers the level across
 * reloads, and stays inside a readable range.
 */
import type { Context } from '@deepseek-ai/cordis'

/** Persisted zoom level as a decimal scale. */
const STORAGE_KEY = 'dsh.ui.zoom'
/** Smallest and largest accepted scale. */
const MIN = 0.5
const MAX = 2
/** One wheel notch. */
const STEP = 0.1

/** Read the persisted scale, falling back to 100% for missing or invalid values. */
function storedZoom(): number {
  const raw = Number(localStorage.getItem(STORAGE_KEY))
  return Number.isFinite(raw) && raw >= MIN && raw <= MAX ? raw : 1
}

/** Apply one scale to the document root. */
function applyZoom(zoom: number): void {
  document.documentElement.style.setProperty('zoom', String(zoom))
}

/**
 * Install Ctrl+wheel zoom for the lifetime of the caller's fiber.
 * @param ctx - owning client context.
 */
export function installUiZoom(ctx: Context): void {
  // Node-side theme tests construct the service without a document.
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  let zoom = storedZoom()
  applyZoom(zoom)
  const onWheel = (event: WheelEvent): void => {
    if (!event.ctrlKey) return
    event.preventDefault()
    const direction = event.deltaY > 0 ? -STEP : STEP
    zoom = Math.min(MAX, Math.max(MIN, Math.round((zoom + direction) * 10) / 10))
    localStorage.setItem(STORAGE_KEY, String(zoom))
    applyZoom(zoom)
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    if (!event.ctrlKey || event.key !== '0') return
    event.preventDefault()
    zoom = 1
    localStorage.setItem(STORAGE_KEY, String(zoom))
    applyZoom(zoom)
  }
  window.addEventListener('wheel', onWheel, { passive: false })
  window.addEventListener('keydown', onKeyDown)
  ctx.effect(() => () => {
    window.removeEventListener('wheel', onWheel)
    window.removeEventListener('keydown', onKeyDown)
  }, 'ui-theme: Ctrl+wheel UI zoom')
}
