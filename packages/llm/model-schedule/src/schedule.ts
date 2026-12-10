/**
 * Pure wall-clock resolution for the automatic model schedule.
 *
 * Every reading of the named IANA zone comes from `Intl.DateTimeFormat` parts
 * and every instant is derived from the zone offset at that instant, so
 * daylight-saving transitions are applied by the platform instead of a fixed
 * offset. The module carries no Cordis dependency.
 *
 * @module @deepseek-ai/dsh-llm-model-schedule/schedule
 */

/** Day filter of one window, judged by the local date the window starts on. */
export type ModelScheduleDays = 'all' | 'weekdays' | 'weekends'

/** One scheduled route window in local wall-clock time. */
export interface ModelScheduleWindow {
  /** Day filter; a cross-midnight window is judged by its starting day. */
  days: ModelScheduleDays
  /** Local start time as `HH:MM`, inclusive. */
  start: string
  /** Local end time as `HH:MM`, exclusive; an end at or before the start continues on the next day. */
  end: string
  /** Provider route the window selects. */
  provider: string
  /** Provider-owned model id the window selects. */
  model: string
  /** Adapter-owned reasoning effort; omission follows the adapter default. */
  reasoningEffort?: string
}

/** Calendar date in one zone, without a time of day. */
interface CalendarDate {
  year: number
  month: number
  day: number
}

/** One zone reading of an instant. */
interface ZoneReading {
  date: CalendarDate
  /** Weekday with Sunday at 0. */
  weekday: number
  /** Minutes elapsed since local midnight. */
  minutes: number
}

/** Validated clock fields of one window. */
interface ClockWindow {
  days: ModelScheduleDays
  start: number
  end: number
}

const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/u
/** Local days searched for the next boundary; past a full week every filter repeats. */
const BOUNDARY_SEARCH_DAYS = 8
const WEEKDAY_INDEX: Readonly<Record<string, number>> = {
  Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
}

/**
 * Encode one route for the pin map and the schedule's own comparison.
 * @param provider - provider route.
 * @param model - provider-owned model id.
 * @returns the pin value naming exactly this route; the first `/` separates its two parts.
 */
export function routeKey(provider: string, model: string): string {
  return `${provider}/${model}`
}

/** Read the wall clock of one zone from platform parts. */
function zoneReading(formatter: Intl.DateTimeFormat, instant: number): { reading: ZoneReading; second: number } {
  let year = 0
  let month = 0
  let day = 0
  let hour = 0
  let minute = 0
  let second = 0
  let weekday = 0
  for (const part of formatter.formatToParts(instant)) {
    switch (part.type) {
      case 'year': year = Number(part.value); break
      case 'month': month = Number(part.value); break
      case 'day': day = Number(part.value); break
      case 'hour': hour = Number(part.value); break
      case 'minute': minute = Number(part.value); break
      case 'second': second = Number(part.value); break
      case 'weekday': weekday = WEEKDAY_INDEX[part.value] ?? 0; break
      // Literal separators carry no field.
      default: break
    }
  }
  return { reading: { date: { year, month, day }, weekday, minutes: hour * 60 + minute }, second }
}

/** Shift one calendar date by whole days, ignoring zone rules. */
function plusDays(date: CalendarDate, days: number): CalendarDate {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days))
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() }
}

/** Weekday of one calendar date, with Sunday at 0. */
function weekdayOf(date: CalendarDate): number {
  return new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay()
}

/** Parse one `HH:MM` field into minutes since midnight, or undefined when it is not a clock time. */
function parseClock(value: string): number | undefined {
  if (!CLOCK.test(value)) return undefined
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5))
}

/** Read the validated clock fields of one window, or undefined when the window is unusable. */
function parseWindow(window: ModelScheduleWindow): ClockWindow | undefined {
  if (window.provider.length === 0 || window.model.length === 0) return undefined
  const start = parseClock(window.start)
  const end = parseClock(window.end)
  if (start === undefined || end === undefined || start === end) return undefined
  return { days: window.days, start, end }
}

/** Whether a day filter admits one local weekday. */
function daysMatch(days: ModelScheduleDays, weekday: number): boolean {
  if (days === 'all') return true
  if (days === 'weekdays') return weekday >= 1 && weekday <= 5
  return weekday === 0 || weekday === 6
}

/** Zone reading and inverse wall-clock mapping for one IANA zone. */
interface ZoneClock {
  /** Wall clock of one instant in the zone. */
  at(instant: number): ZoneReading
  /** Instant whose wall clock in the zone reads the given local date and minute. */
  instantOf(date: CalendarDate, minutes: number): number
}

/** Build the zone reader for one IANA zone; an invalid zone throws from `Intl`. */
function zoneClock(timeZone: string): ZoneClock {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
  })

  /** Zone offset in milliseconds at one instant. */
  const offsetAt = (instant: number): number => {
    const { reading, second } = zoneReading(formatter, instant)
    const { year, month, day } = reading.date
    const asUtc = Date.UTC(year, month - 1, day, Math.floor(reading.minutes / 60), reading.minutes % 60, second)
    return asUtc - Math.floor(instant / 1000) * 1000
  }

  /** Whether one instant reads exactly the requested wall clock. */
  const readsWallClock = (instant: number, date: CalendarDate, hour: number, minute: number): boolean => {
    const { reading } = zoneReading(formatter, instant)
    return reading.date.year === date.year && reading.date.month === date.month && reading.date.day === date.day
      && reading.minutes === hour * 60 + minute
  }

  return {
    at: (instant: number): ZoneReading => zoneReading(formatter, instant).reading,
    instantOf: (date: CalendarDate, minutes: number): number => {
      const hour = Math.floor(minutes / 60)
      const minute = minutes % 60
      const target = Date.UTC(date.year, date.month - 1, date.day, hour, minute)
      const before = offsetAt(target)
      const candidate = target - before
      const after = offsetAt(candidate)
      if (after === before) return candidate
      if (readsWallClock(candidate, date, hour, minute)) return candidate
      const alternative = target - after
      if (readsWallClock(alternative, date, hour, minute)) return alternative
      // A wall clock the zone skips (spring-forward) keeps the offset in force
      // before the transition, so the boundary lands inside the skipped hour.
      return candidate
    },
  }
}

/**
 * Resolve the window that covers one instant, in array order.
 *
 * A window with `start < end` covers `[start, end)` on a day its filter admits.
 * A window with `start > end` runs across midnight, so the time after `start`
 * belongs to the window starting that day and the time before `end` belongs to
 * the one starting the previous day; the day filter follows the starting day.
 * A window with an unusable field, an empty provider or model, or equal start
 * and end times is ignored.
 * @param now - instant to resolve.
 * @param timeZone - IANA zone whose wall clock decides the window; an unknown zone throws.
 * @param windows - configured windows; the first matching entry wins.
 * @returns the matched window, or undefined when no window covers `now`.
 */
export function resolveWindow(
  now: Date,
  timeZone: string,
  windows: readonly ModelScheduleWindow[],
): ModelScheduleWindow | undefined {
  const clock = zoneClock(timeZone)
  const reading = clock.at(now.getTime())
  for (const window of windows) {
    const parsed = parseWindow(window)
    if (parsed === undefined) continue
    const previousDay = (reading.weekday + 6) % 7
    const matches = parsed.start < parsed.end
      ? reading.minutes >= parsed.start && reading.minutes < parsed.end && daysMatch(parsed.days, reading.weekday)
      : reading.minutes >= parsed.start
        ? daysMatch(parsed.days, reading.weekday)
        : reading.minutes < parsed.end && daysMatch(parsed.days, previousDay)
    if (matches) return window
  }
  return undefined
}

/**
 * Find the next instant at which any configured window starts or ends.
 *
 * Local days are scanned up to a week past `now`, which covers every day
 * filter, and each start is paired with the end it opens: the same local day
 * for an ordinary window and the following day for a cross-midnight one. A
 * wall clock skipped by a spring-forward transition keeps the pre-transition
 * offset, and one repeated by a fall-back transition resolves to the earlier
 * instant.
 * @param now - instant the search starts strictly after.
 * @param timeZone - IANA zone whose wall clock places the boundaries; an unknown zone throws.
 * @param windows - configured windows; unusable entries are ignored.
 * @returns the next boundary, or undefined when no window can produce one.
 */
export function nextBoundary(
  now: Date,
  timeZone: string,
  windows: readonly ModelScheduleWindow[],
): Date | undefined {
  const nowMs = now.getTime()
  const clock = zoneClock(timeZone)
  const today = clock.at(nowMs).date
  let next: number | undefined
  for (let offset = 0; offset <= BOUNDARY_SEARCH_DAYS; offset++) {
    const date = plusDays(today, offset)
    const weekday = weekdayOf(date)
    for (const window of windows) {
      const parsed = parseWindow(window)
      if (parsed === undefined || !daysMatch(parsed.days, weekday)) continue
      const start = clock.instantOf(date, parsed.start)
      if (start > nowMs && (next === undefined || start < next)) next = start
      const end = clock.instantOf(parsed.start < parsed.end ? date : plusDays(date, 1), parsed.end)
      if (end > nowMs && (next === undefined || end < next)) next = end
    }
  }
  return next === undefined ? undefined : new Date(next)
}

/**
 * Whether one Session's pin keeps the schedule from applying a window.
 *
 * A pin is a route key (see {@link routeKey}) stored per Session id. The
 * Session is pinned when the map holds its id and the resolved window either
 * does not exist or selects a different route: a pin naming exactly the
 * window's route already satisfies the schedule, so the schedule may select
 * that same route without overriding the person's choice.
 * @param pins - Session id to pinned route key.
 * @param sessionId - Session the schedule is about to switch.
 * @param resolved - window covering the current instant, if any.
 * @returns whether the pin overrides the resolved window.
 */
export function isPinned(
  pins: Readonly<Record<string, string>>,
  sessionId: string,
  resolved: ModelScheduleWindow | undefined,
): boolean {
  if (!Object.hasOwn(pins, sessionId)) return false
  if (resolved === undefined) return true
  return pins[sessionId] !== routeKey(resolved.provider, resolved.model)
}
