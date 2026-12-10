/**
 * Wall-clock window resolution: plain zones, DST zones, cross-midnight
 * windows, day filters, priority order, and boundary instants.
 */
import { describe, expect, it } from 'vitest'
import {
  isPinned,
  nextBoundary,
  resolveWindow,
  routeKey,
  type ModelScheduleWindow,
} from '../src/schedule.ts'

/** A window covering 09:00-18:00 every day on one route. */
function allDayRoute(provider = 'provider', model = 'model'): ModelScheduleWindow {
  return { days: 'all', start: '09:00', end: '18:00', provider, model }
}

/** Build one window with the fields a case varies. */
function window(changes: Partial<ModelScheduleWindow> & Pick<ModelScheduleWindow, 'start' | 'end'>): ModelScheduleWindow {
  return { days: 'all', provider: 'provider', model: 'model', ...changes }
}

describe('resolveWindow', () => {
  it('resolves a plain zone wall clock (Asia/Shanghai, no DST)', () => {
    const windows = [allDayRoute()]
    // 02:00Z is 10:00 in Asia/Shanghai.
    expect(resolveWindow(new Date('2026-06-01T02:00:00Z'), 'Asia/Shanghai', windows)).toBe(windows[0])
    // 00:00Z is 08:00 local, before the window.
    expect(resolveWindow(new Date('2026-06-01T00:00:00Z'), 'Asia/Shanghai', windows)).toBeUndefined()
    // 10:00Z is 18:00 local, the exclusive end.
    expect(resolveWindow(new Date('2026-06-01T10:00:00Z'), 'Asia/Shanghai', windows)).toBeUndefined()
    expect(resolveWindow(new Date('2026-06-01T09:59:00Z'), 'Asia/Shanghai', windows)).toBe(windows[0])
  })

  it('applies the daylight-saving offset of the instant (America/New_York spring forward)', () => {
    const windows = [window({ start: '08:00', end: '17:00' })]
    // 2026-03-08 starts on EST (UTC-5) and switches to EDT (UTC-4) at 07:00Z.
    // 12:30Z reads 08:30 EDT, which only matches through the post-transition offset.
    expect(resolveWindow(new Date('2026-03-08T12:30:00Z'), 'America/New_York', windows)).toBe(windows[0])
    // 04:00Z reads 23:00 EST on the day before the transition.
    expect(resolveWindow(new Date('2026-03-08T04:00:00Z'), 'America/New_York', windows)).toBeUndefined()
  })

  it('reads both repeats of an hour the fall-back transition repeats (America/New_York)', () => {
    const repeated = [window({ start: '01:00', end: '02:00' })]
    // 2026-11-01 repeats 01:00-02:00: 05:30Z is 01:30 EDT and 06:30Z is 01:30 EST.
    expect(resolveWindow(new Date('2026-11-01T05:30:00Z'), 'America/New_York', repeated)).toBe(repeated[0])
    expect(resolveWindow(new Date('2026-11-01T06:30:00Z'), 'America/New_York', repeated)).toBe(repeated[0])
    // The hour after the repeat reads 02:30 EST at 07:30Z, outside the window.
    expect(resolveWindow(new Date('2026-11-01T07:30:00Z'), 'America/New_York', repeated)).toBeUndefined()
  })

  it('handles a window that crosses midnight', () => {
    const windows = [window({ start: '22:00', end: '06:00' })]
    // 15:00Z is 23:00 on 2026-06-01, inside the window that started that day.
    expect(resolveWindow(new Date('2026-06-01T15:00:00Z'), 'Asia/Shanghai', windows)).toBe(windows[0])
    // 21:00Z is 05:00 on 2026-06-02, inside the window that started the day before.
    expect(resolveWindow(new Date('2026-06-01T21:00:00Z'), 'Asia/Shanghai', windows)).toBe(windows[0])
    // 23:00Z is 07:00 on 2026-06-02, after the window.
    expect(resolveWindow(new Date('2026-06-01T23:00:00Z'), 'Asia/Shanghai', windows)).toBeUndefined()
  })

  it('filters weekdays and weekends by the day the window starts', () => {
    const weekdays = [window({ days: 'weekdays', start: '09:00', end: '18:00' })]
    const weekends = [window({ days: 'weekends', start: '09:00', end: '18:00' })]
    // 2026-06-01 is a Monday; 2026-06-06 is a Saturday.
    expect(resolveWindow(new Date('2026-06-01T02:00:00Z'), 'Asia/Shanghai', weekdays)).toBe(weekdays[0])
    expect(resolveWindow(new Date('2026-06-06T02:00:00Z'), 'Asia/Shanghai', weekdays)).toBeUndefined()
    expect(resolveWindow(new Date('2026-06-06T02:00:00Z'), 'Asia/Shanghai', weekends)).toBe(weekends[0])
    expect(resolveWindow(new Date('2026-06-01T02:00:00Z'), 'Asia/Shanghai', weekends)).toBeUndefined()
  })

  it('judges a cross-midnight window by the weekday it started on', () => {
    const weekends = [window({ days: 'weekends', start: '22:00', end: '06:00' })]
    // Sunday 23:00 local starts a weekend window.
    expect(resolveWindow(new Date('2026-06-07T15:00:00Z'), 'Asia/Shanghai', weekends)).toBe(weekends[0])
    // Monday 05:00 local still belongs to the window that started on Sunday.
    expect(resolveWindow(new Date('2026-06-07T21:00:00Z'), 'Asia/Shanghai', weekends)).toBe(weekends[0])
    // Saturday 05:00 local belongs to the window that started on Friday.
    expect(resolveWindow(new Date('2026-06-05T21:00:00Z'), 'Asia/Shanghai', weekends)).toBeUndefined()
  })

  it('returns the first matching window of an unsorted list', () => {
    const first = allDayRoute('first-provider', 'first-model')
    const second = allDayRoute('second-provider', 'second-model')
    const weekend = window({ days: 'weekends', start: '09:00', end: '18:00' })
    // A Saturday, where all three could match: the array order decides.
    expect(resolveWindow(new Date('2026-06-06T02:00:00Z'), 'Asia/Shanghai', [weekend, first, second])).toBe(weekend)
    // A Monday, where only the two daily windows match.
    expect(resolveWindow(new Date('2026-06-01T02:00:00Z'), 'Asia/Shanghai', [weekend, first, second])).toBe(first)
  })

  it('ignores windows with unusable fields or no route', () => {
    const now = new Date('2026-06-01T02:00:00Z')
    const usable = allDayRoute()
    const candidates: ModelScheduleWindow[] = [
      window({ start: '9:00', end: '18:00' }),
      window({ start: '09:00', end: '9:00' }),
      window({ start: '09:00', end: '09:00' }),
      window({ start: '09:00', end: '18:00', provider: '' }),
      window({ start: '09:00', end: '18:00', model: '' }),
      usable,
    ]
    expect(resolveWindow(now, 'Asia/Shanghai', candidates)).toBe(usable)
    expect(resolveWindow(now, 'Asia/Shanghai', [])).toBeUndefined()
    expect(resolveWindow(now, 'Asia/Shanghai', candidates.slice(0, -1))).toBeUndefined()
  })
})

describe('nextBoundary', () => {
  it('returns the start and end of the current window', () => {
    const windows = [allDayRoute()]
    // 08:00 local is before the start.
    expect(nextBoundary(new Date('2026-06-01T00:00:00Z'), 'Asia/Shanghai', windows))
      .toEqual(new Date('2026-06-01T01:00:00Z'))
    // 13:00 local is inside the window, so the end comes next.
    expect(nextBoundary(new Date('2026-06-01T05:00:00Z'), 'Asia/Shanghai', windows))
      .toEqual(new Date('2026-06-01T10:00:00Z'))
  })

  it('is strictly after the given instant', () => {
    const windows = [allDayRoute()]
    // 18:00 local is the end itself, so the next boundary is tomorrow's start.
    expect(nextBoundary(new Date('2026-06-01T10:00:00Z'), 'Asia/Shanghai', windows))
      .toEqual(new Date('2026-06-02T01:00:00Z'))
  })

  it('skips days the window filter excludes', () => {
    const weekdays = [window({ days: 'weekdays', start: '09:00', end: '18:00' })]
    // Friday 2026-06-05 12:00 local is inside the window, so Friday's end comes next.
    expect(nextBoundary(new Date('2026-06-05T04:00:00Z'), 'Asia/Shanghai', weekdays))
      .toEqual(new Date('2026-06-05T10:00:00Z'))
    // Friday 19:00 local is past it, so the weekend is skipped for Monday's start.
    expect(nextBoundary(new Date('2026-06-05T11:00:00Z'), 'Asia/Shanghai', weekdays))
      .toEqual(new Date('2026-06-08T01:00:00Z'))
  })

  it('pairs a cross-midnight start with the next day’s end', () => {
    const windows = [window({ start: '22:00', end: '06:00' })]
    // Monday 12:00 local: the next boundary is Monday's start, not Monday's end.
    expect(nextBoundary(new Date('2026-06-01T04:00:00Z'), 'Asia/Shanghai', windows))
      .toEqual(new Date('2026-06-01T14:00:00Z'))
    // Monday 23:00 local: the next boundary is Tuesday 06:00 local.
    expect(nextBoundary(new Date('2026-06-01T15:00:00Z'), 'Asia/Shanghai', windows))
      .toEqual(new Date('2026-06-01T22:00:00Z'))
  })

  it('resolves boundaries across a spring-forward transition', () => {
    const windows = [window({ start: '02:00', end: '04:00' })]
    // 2026-03-08 00:00 EST skips 02:00-03:00; the start boundary is the transition instant.
    expect(nextBoundary(new Date('2026-03-08T05:00:00Z'), 'America/New_York', windows))
      .toEqual(new Date('2026-03-08T07:00:00Z'))
    // The end reads 04:00 EDT, one hour after the transition instant.
    expect(nextBoundary(new Date('2026-03-08T07:00:00Z'), 'America/New_York', windows))
      .toEqual(new Date('2026-03-08T08:00:00Z'))
  })

  it('resolves the repeated hour to its first instant in a fall-back transition', () => {
    const windows = [window({ start: '01:00', end: '02:00' })]
    // 2026-11-01 00:00 EDT: the start boundary is 01:00 EDT, the earlier occurrence.
    expect(nextBoundary(new Date('2026-11-01T04:00:00Z'), 'America/New_York', windows))
      .toEqual(new Date('2026-11-01T05:00:00Z'))
    // From the first 01:00, the end reads 02:00 EST and skips the repeated hour.
    expect(nextBoundary(new Date('2026-11-01T05:00:00Z'), 'America/New_York', windows))
      .toEqual(new Date('2026-11-01T07:00:00Z'))
  })

  it('returns undefined without a usable window', () => {
    const now = new Date('2026-06-01T00:00:00Z')
    expect(nextBoundary(now, 'Asia/Shanghai', [])).toBeUndefined()
    expect(nextBoundary(now, 'Asia/Shanghai', [window({ start: '9:00', end: '18:00' })])).toBeUndefined()
  })
})

describe('isPinned', () => {
  const resolved = allDayRoute('window-provider', 'window-model')

  it('treats a Session without an entry as unpinned', () => {
    expect(isPinned({}, 'session-a', resolved)).toBe(false)
    expect(isPinned({ 'session-b': routeKey('x', 'y') }, 'session-a', resolved)).toBe(false)
  })

  it('keeps a pin whose route differs from the window', () => {
    const pins = { 'session-a': routeKey('manual-provider', 'manual-model') }
    expect(isPinned(pins, 'session-a', resolved)).toBe(true)
    expect(isPinned(pins, 'session-a', undefined)).toBe(true)
  })

  it('reports a pin that names the window route as satisfied', () => {
    const pins = { 'session-a': routeKey('window-provider', 'window-model') }
    expect(isPinned(pins, 'session-a', resolved)).toBe(false)
  })

  it('encodes a route as provider then model around the first slash', () => {
    expect(routeKey('provider', 'model')).toBe('provider/model')
  })
})
