/** Automatic update-check preferences: enable/disable and interval. */
import { useCallback, useState } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, PropsHooks, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DesktopUpdateScheduleState } from '../types.ts'
import css from './UpdateScheduleRow.module.css'

/** Injected face: current preferences and their write. */
export interface UpdateScheduleInjected {
  hooks: {
    /** Shell-owned auto-check preferences. */
    schedule: HostObservable<DesktopUpdateScheduleState>
  }
  /** Persist a partial preference update. */
  setSchedule: (preferences: Partial<DesktopUpdateScheduleState>) => Promise<void>
}

/** Composed props of the update-schedule rows. */
export type UpdateScheduleRowProps =
  PropsRuntime<'settings.general.group.updates.item'>
  & PropsLocale<'settings'>
  & Omit<UpdateScheduleInjected, 'hooks'>
  & PropsHooks<UpdateScheduleInjected['hooks']>

/** One interval option in minutes. */
const INTERVALS = [5, 10, 15, 30, 60, 120] as const

/**
 * Render the automatic-check switch and interval selector.
 * @param props - locale seat, preferences hook, and the write.
 * @returns the settings rows.
 */
export function UpdateScheduleRow({ useSchedule, setSchedule, t }: UpdateScheduleRowProps) {
  const schedule = useSchedule(value => value)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const update = useCallback((preferences: Partial<DesktopUpdateScheduleState>): void => {
    setFailed(false)
    setBusy(true)
    setSchedule(preferences).catch(() => { setFailed(true) }).finally(() => { setBusy(false) })
  }, [setSchedule])
  const onToggle = useCallback((enabled: boolean): void => { update({ autoCheck: enabled }) }, [update])
  const onInterval = useCallback((event: { currentTarget: HTMLSelectElement }): void => {
    update({ intervalMinutes: Number(event.currentTarget.value) })
  }, [update])
  return (
    <div className={css.wrap}>
      <div className={css.row}>
        <div className={css.text}>
          <div className={css.title}>{t('updateSchedule.autoCheck.title')}</div>
          <div className={css.description}>{t('updateSchedule.autoCheck.description')}</div>
          {failed && <div className={css.error} role="alert">{t('updateSchedule.error')}</div>}
        </div>
        <Switch checked={schedule.autoCheck} disabled={busy} label={t('updateSchedule.autoCheck.title')} onChange={onToggle} />
      </div>
      <div className={css.row}>
        <div className={css.text}>
          <div className={css.title}>{t('updateSchedule.interval.title')}</div>
          <div className={css.description}>{t('updateSchedule.interval.description')}</div>
        </div>
        <select
          className={css.select}
          aria-label={t('updateSchedule.interval.title')}
          value={schedule.intervalMinutes}
          disabled={busy || !schedule.autoCheck}
          onChange={onInterval}
        >
          {INTERVALS.map(minutes => (
            <option key={minutes} value={minutes}>{t('updateSchedule.minutes', { n: minutes })}</option>
          ))}
        </select>
      </div>
    </div>
  )
}
