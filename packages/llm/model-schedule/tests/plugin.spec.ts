/**
 * Plugin behavior: the master switch, one switch per turn, pin overrides, and
 * an unmatched wall clock leaving the Session's selection alone.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import ModelSchedule from '../src/index.ts'
import { routeKey, type ModelScheduleWindow } from '../src/schedule.ts'

const SESSION = brandString<SessionId>('session-a')

/** One `HH:MM` clock value from minutes since midnight. */
function clock(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

/** Whether one window covers the current UTC minute; the context zone is UTC. */
function coversNow(window: ModelScheduleWindow): boolean {
  const minute = Math.floor((Date.now() % 86_400_000) / 60_000)
  const start = Number(window.start.slice(0, 2)) * 60 + Number(window.start.slice(3, 5))
  const end = Number(window.end.slice(0, 2)) * 60 + Number(window.end.slice(3, 5))
  return start < end ? minute >= start && minute < end : minute >= start || minute < end
}

/** A window covering the present minute. */
function coveringWindow(): ModelScheduleWindow {
  const window: ModelScheduleWindow = {
    days: 'all', start: '00:00', end: '23:59', provider: 'scheduled', model: 'day-model',
  }
  // The last minute of the UTC day is the one this window excludes.
  return coversNow(window) ? window : { ...window, start: '23:59', end: '00:00' }
}

/** A window whose one minute is two hours away from the present minute. */
function nonMatchingWindow(): ModelScheduleWindow {
  const minute = Math.floor((Date.now() % 86_400_000) / 60_000)
  const candidate = (minute + 120) % 1440
  const start = candidate >= 1439 ? 0 : candidate
  return { days: 'all', start: clock(start), end: clock(start + 1), provider: 'scheduled', model: 'day-model' }
}

interface TestHarness {
  ctx: Context
  agent: Agent
  /** Selections the plugin recorded, in order. */
  selects: ModelSelection[]
  /** Emit the claim that opens one turn. */
  claim: (turn: number) => void
  /** Pin file this plugin owns. */
  pinsFile: string
}

/**
 * Mount the plugin on a hand-built context whose Agent has no recorded route,
 * so every switch it applies is observable.
 */
async function harness(options: { enabled: boolean; windows: ModelScheduleWindow[]; pins?: Record<string, string> }): Promise<TestHarness> {
  const home = mkdtempSync(join(tmpdir(), 'model-schedule-'))
  onTestFinished(() => { rmSync(home, { recursive: true, force: true }) })
  const pinsFile = join(home, 'model-schedule.json')
  if (options.pins !== undefined) writeFileSync(pinsFile, `${JSON.stringify({ version: 1, pins: options.pins }, undefined, 2)}\n`)
  const ctx = new Context()
  onTestFinished(() => { void ctx.fiber.dispose() })
  await ctx.plugin(ModelSchedule, {
    enabled: options.enabled, timeZone: 'UTC', windows: options.windows, pinsFile,
  })
  const selects: ModelSelection[] = []
  const agent = {
    id: SESSION,
    model: {
      current: (): ModelSelection | undefined => undefined,
      select: (selection: Readonly<ModelSelection>): void => { selects.push({ ...selection }) },
    },
  } as Agent
  const message = createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } })
  return { ctx, agent, selects, pinsFile, claim: (turn) => { ctx.emit('agent/inbox/claimed', { agent, message, turn }) } }
}

describe('ModelSchedule', () => {
  it('does nothing while the master switch is off', async () => {
    const test = await harness({ enabled: false, windows: [coveringWindow()] })
    test.claim(1)
    test.claim(2)
    expect(test.selects).toEqual([])
  })

  it('switches once per turn while a window covers the wall clock', async () => {
    const test = await harness({ enabled: true, windows: [coveringWindow()] })
    test.claim(1)
    expect(test.selects).toEqual([{ provider: 'scheduled', model: 'day-model' }])
    // A later claim in the same turn is not a new turn and records nothing.
    test.claim(1)
    expect(test.selects).toHaveLength(1)
    test.claim(2)
    expect(test.selects).toHaveLength(2)
  })

  it('never switches a Session the pin file holds', async () => {
    const pins = { [String(SESSION)]: routeKey('manual', 'chosen-model') }
    const test = await harness({ enabled: true, windows: [coveringWindow()], pins })
    test.claim(1)
    expect(test.selects).toEqual([])
  })

  it('leaves the selection untouched when no window covers the wall clock', async () => {
    const test = await harness({ enabled: true, windows: [nonMatchingWindow()] })
    test.claim(1)
    expect(test.selects).toEqual([])
  })

  it('records the reasoning effort the window names', async () => {
    const test = await harness({
      enabled: true,
      windows: [{ ...coveringWindow(), reasoningEffort: 'high' }],
    })
    test.claim(1)
    expect(test.selects).toEqual([{ provider: 'scheduled', model: 'day-model', reasoningEffort: 'high' }])
  })

  it('pins and unpins through the service, persisting the pin file', async () => {
    const test = await harness({ enabled: true, windows: [coveringWindow()] })
    await test.ctx.modelSchedule.pin(String(SESSION), { provider: 'manual', model: 'chosen-model' })
    expect(test.ctx.modelSchedule.snapshot().pins).toEqual({ [String(SESSION)]: 'manual/chosen-model' })
    expect(JSON.parse(readFileSync(test.pinsFile, 'utf8'))).toEqual({
      version: 1, pins: { [String(SESSION)]: 'manual/chosen-model' },
    })
    test.claim(1)
    expect(test.selects).toEqual([])

    await test.ctx.modelSchedule.unpin(String(SESSION))
    expect(test.ctx.modelSchedule.snapshot().pins).toEqual({})
    expect(JSON.parse(readFileSync(test.pinsFile, 'utf8'))).toEqual({ version: 1, pins: {} })
    test.claim(2)
    expect(test.selects).toEqual([{ provider: 'scheduled', model: 'day-model' }])
  })

  it('reports the configured switch, zone, and windows in its snapshot', async () => {
    const windows = [coveringWindow()]
    const test = await harness({ enabled: true, windows })
    expect(test.ctx.modelSchedule.snapshot()).toEqual({ enabled: true, timeZone: 'UTC', windows, pins: {} })
  })
})
