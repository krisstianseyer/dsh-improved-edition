// @vitest-environment jsdom
/** Ctrl+wheel UI zoom scaling, persistence, reset, and teardown. @module */
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it } from 'vitest'
import { installUiZoom } from '../src/client/ui-zoom.ts'

afterEach(() => {
  localStorage.clear()
  document.documentElement.style.removeProperty('zoom')
})

function wheel(deltaY: number, ctrlKey = true): void {
  window.dispatchEvent(new WheelEvent('wheel', { deltaY, ctrlKey, cancelable: true, bubbles: true }))
}

it('zooms with Ctrl+wheel, persists the level, resets with Ctrl+0, and stops on teardown', async () => {
  const ctx = new Context()
  installUiZoom(ctx)
  expect(document.documentElement.style.getPropertyValue('zoom')).toBe('1')

  wheel(-1)
  expect(document.documentElement.style.getPropertyValue('zoom')).toBe('1.1')
  expect(localStorage.getItem('dsh.ui.zoom')).toBe('1.1')

  wheel(1)
  wheel(1)
  expect(document.documentElement.style.getPropertyValue('zoom')).toBe('0.9')

  // A plain wheel never zooms.
  wheel(-1, false)
  expect(document.documentElement.style.getPropertyValue('zoom')).toBe('0.9')

  window.dispatchEvent(new KeyboardEvent('keydown', { key: '0', ctrlKey: true, cancelable: true }))
  expect(document.documentElement.style.getPropertyValue('zoom')).toBe('1')

  await ctx.fiber.dispose()
  wheel(-1)
  expect(document.documentElement.style.getPropertyValue('zoom')).toBe('1')
})

it('clamps the range and ignores a corrupted stored value', async () => {
  localStorage.setItem('dsh.ui.zoom', 'nonsense')
  const ctx = new Context()
  installUiZoom(ctx)
  expect(document.documentElement.style.getPropertyValue('zoom')).toBe('1')
  for (let index = 0; index < 20; index += 1) wheel(-1)
  expect(document.documentElement.style.getPropertyValue('zoom')).toBe('2')
  for (let index = 0; index < 40; index += 1) wheel(1)
  expect(document.documentElement.style.getPropertyValue('zoom')).toBe('0.5')
  await ctx.fiber.dispose()
})
