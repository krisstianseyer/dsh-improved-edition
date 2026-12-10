/**
 * Time-zone-aware automatic model switching with a per-Session pin override.
 *
 * The plugin listens for the claim that opens a turn, which the loop emits
 * synchronously before it reads `agent.model.current()`, and records the
 * window's route through `agent.model.select()`. It never switches a pinned
 * Session and does nothing while `enabled` is false. The pin file lives under
 * `$DSH_HOME` and the public `modelSchedule` service owns it.
 *
 * @module @deepseek-ai/dsh-llm-model-schedule
 */

import type { Context, Volatile } from '@deepseek-ai/cordis'
import { Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type { SettingsPathOp } from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-settings'
import { pinsPath, readPins, writePins } from './pins.ts'
import { isPinned, resolveWindow, routeKey, type ModelScheduleWindow } from './schedule.ts'

export type { ModelScheduleDays, ModelScheduleWindow } from './schedule.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Automatic model switching, its pin overrides, and the master switch. */
    modelSchedule: ModelSchedule
  }
}

/** Cordis plugin name, also the settings namespace of the shipped profile row. */
export const name = 'model-schedule'

/** Day filters accepted by the window schema. */
const WINDOW_DAYS = ['all', 'weekdays', 'weekends'] as const
/** Wall-clock field format accepted by the window schema. */
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/u

/** Default zone used until configuration names another one. */
const DEFAULT_TIME_ZONE = 'Asia/Shanghai'

/** Deployable configuration; every field is live so the settings document can edit it. */
export interface Config {
  /** Master switch. False leaves every Session's model selection untouched. */
  enabled: Volatile<boolean>
  /** IANA zone whose wall clock places the windows. */
  timeZone: Volatile<string>
  /** Windows in priority order; the first one covering the current instant wins. */
  windows: Volatile<ModelScheduleWindow[]>
  /** Pin file path; omitted stores `$DSH_HOME/model-schedule.json`. */
  pinsFile: Volatile<string | undefined>
}

/** Current switch, zone, windows, and pins, detached from the live references. */
export interface ModelScheduleSnapshot {
  /** Whether automatic switching is enabled. */
  enabled: boolean
  /** IANA zone whose wall clock places the windows. */
  timeZone: string
  /** Configured windows, copied from the live configuration. */
  windows: readonly ModelScheduleWindow[]
  /** Session id to pinned route key (see `routeKey`). */
  pins: Readonly<Record<string, string>>
}

/**
 * Read the route one window selects and build the Agent-facing selection.
 * @param window - matched window.
 * @returns the complete selection, omitting an absent reasoning effort.
 */
function windowSelection(window: ModelScheduleWindow): ModelSelection {
  const effort = window.reasoningEffort
  return {
    provider: window.provider,
    model: window.model,
    ...effort === undefined || effort.length === 0
      ? {}
      : { reasoningEffort: brandString<ReasoningEffortId>(effort) },
  }
}

/**
 * Whether one Agent already stands on a selection.
 * @param current - Agent's current selection, or undefined when it has none.
 * @param selection - selection the schedule would record.
 * @returns whether the recorded selection would be a no-op.
 */
function sameSelection(current: Readonly<ModelSelection> | undefined, selection: ModelSelection): boolean {
  return current !== undefined
    && current.provider === selection.provider
    && current.model === selection.model
    && current.reasoningEffort === selection.reasoningEffort
}

/**
 * Automatic model scheduling over the configured wall-clock windows.
 *
 * The constructor loads the pin file, so a file this plugin cannot read or
 * decode fails plugin load rather than leaving an ambiguous pin state.
 */
export class ModelSchedule extends Service {
  static Config = z.object({
    enabled: z.boolean().default(false)
      .description('Switch a Session model automatically while a window is active.').volatile(),
    timeZone: z.string().default(DEFAULT_TIME_ZONE)
      .description('IANA time zone whose wall clock places the windows, for example Asia/Shanghai.').volatile(),
    windows: z.array(z.object({
      days: z.union(WINDOW_DAYS).default('all').description('Days the window applies to, judged by the day it starts.'),
      start: z.string().pattern(CLOCK).description('Local start time as HH:MM, inclusive.'),
      end: z.string().pattern(CLOCK).description('Local end time as HH:MM, exclusive; an earlier end crosses midnight.'),
      provider: z.string().required().description('Provider route the window selects.'),
      model: z.string().required().description('Provider-owned model id the window selects.'),
      reasoningEffort: z.string().description('Adapter-owned reasoning effort; omission follows the adapter default.'),
    })).default([]).description('Windows in priority order; the first one covering the current instant wins.').volatile(),
    pinsFile: z.string()
      .description('Pin file path; omitted stores $DSH_HOME/model-schedule.json.').volatile(),
  })

  /** Session id to pinned route key, loaded from the pin file. */
  private pins: Record<string, string>
  /** Absolute path of the pin file. */
  private readonly pinsFile: string
  /** Serializes pin writes, so one replacement per committed change reaches the file. */
  private writes: Promise<void> = Promise.resolve()
  /** Turn already served per Session, so one turn opens with at most one switch. */
  private readonly servedTurn = new Map<string, number>()

  /**
   * @param ctx - plugin context that owns the listeners and the log line.
   * @param config - live configuration references, sampled per turn.
   * @throws when the configured or default time zone is not a zone `Intl` knows, or the pin file is unusable.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'modelSchedule')
    this.pinsFile = pinsPath(config.pinsFile.get())
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: config.timeZone.get() })
    } catch (error: unknown) {
      throw new Error(`model-schedule: invalid IANA timeZone ${JSON.stringify(config.timeZone.get())}`, { cause: error })
    }
    this.pins = readPins(this.pinsFile)
    ctx.on('agent/inbox/claimed', ({ agent, turn }) => { this.apply(agent, turn) })
    ctx.on('agent/disposed', ({ agent }) => { this.servedTurn.delete(String(agent.id)) })
  }

  /**
   * Read the switch, zone, windows, and pins this plugin currently holds.
   * @returns a detached snapshot; mutations replace the pin map, never its contents.
   */
  snapshot(): ModelScheduleSnapshot {
    return {
      enabled: this.config.enabled.get(),
      timeZone: this.config.timeZone.get(),
      windows: this.config.windows.get().map(window => ({ ...window })),
      pins: { ...this.pins },
    }
  }

  /**
   * Pin one Session to a route, so the schedule stops switching it until unpinned.
   * @param sessionId - Session the pin applies to.
   * @param selection - route the person chose.
   * @returns fulfillment after the pin file holds the new map.
   */
  async pin(sessionId: string, selection: Pick<ModelSelection, 'provider' | 'model'>): Promise<void> {
    const pin = routeKey(selection.provider, selection.model)
    await this.commit(pins => pins[sessionId] === pin ? pins : { ...pins, [sessionId]: pin })
  }

  /**
   * Release one Session's pin.
   * @param sessionId - Session whose pin is removed.
   * @returns fulfillment after the pin file holds the new map.
   */
  async unpin(sessionId: string): Promise<void> {
    await this.commit(pins => Object.fromEntries(Object.entries(pins).filter(([key]) => key !== sessionId)))
  }

  /**
   * Write the master switch into this plugin's settings entry.
   *
   * The settings document is the single home of the switch, so this method edits
   * it instead of shadowing it with process state. A deployment without a
   * settings service, or whose row id differs from this plugin's name, rejects.
   * @param enabled - whether automatic switching is on.
   * @returns fulfillment after the settings document holds the new value.
   */
  async setEnabled(enabled: boolean): Promise<void> {
    const settings = this.ctx.get('settings')
    if (settings === undefined) {
      throw new Error('model-schedule: setEnabled needs the settings service; set the `enabled` field in the composition instead')
    }
    const ops: SettingsPathOp[] = [{ op: 'set', path: ['enabled'], value: enabled }]
    await settings.mutate(name, ops)
  }

  /** Whether a wall clock falls in the first window that covers it. */
  private coveringWindow(): ModelScheduleWindow | undefined {
    const timeZone = this.config.timeZone.get()
    try {
      return resolveWindow(new Date(), timeZone, this.config.windows.get())
    } catch (error: unknown) {
      // A live settings edit accepts any string, so an unusable zone is reported here instead of failing the turn.
      this.ctx.logger.warn(`model-schedule: cannot read time zone ${JSON.stringify(timeZone)}: ${String(error)}`)
      return undefined
    }
  }

  /** Switch one Agent for the turn its claim opened, if the schedule and its pins allow it. */
  private apply(agent: Agent, turn: number): void {
    if (!this.config.enabled.get()) return
    const sessionId = String(agent.id)
    if (this.servedTurn.get(sessionId) === turn) return
    this.servedTurn.set(sessionId, turn)
    const window = this.coveringWindow()
    if (window === undefined || isPinned(this.pins, sessionId, window)) return
    const selection = windowSelection(window)
    if (sameSelection(agent.model.current(), selection)) return
    agent.model.select(selection)
    this.ctx.logger.info(
      `model-schedule: session ${sessionId} switched to ${window.provider}/${window.model} (window ${window.start}-${window.end} ${this.config.timeZone.get()})`,
    )
  }

  /** Apply one change to the pin map and persist it before publishing the new map. */
  private commit(change: (pins: Record<string, string>) => Record<string, string>): Promise<void> {
    const write = this.writes.then(async () => {
      const next = change(this.pins)
      if (next === this.pins) return
      await writePins(this.pinsFile, next)
      this.pins = next
    })
    this.writes = write.catch(() => {})
    return write
  }
}

export default ModelSchedule


