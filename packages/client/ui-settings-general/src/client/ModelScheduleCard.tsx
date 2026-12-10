/** Automatic model switching: the master switch, the zone, and the window list. */
import { useCallback, useId, useState } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsHooks, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  ModelScheduleCardInjected,
  ModelScheduleDays,
  ModelScheduleProviderView,
  ModelScheduleWindowSettings,
} from './model-schedule-card-controller.ts'
import css from './ModelScheduleCard.module.css'

/** Composed props of the automatic model switching rows. */
export type ModelScheduleCardProps =
  PropsRuntime<'settings.general.item'>
  & PropsLocale<'settings'>
  & Omit<ModelScheduleCardInjected, 'hooks'>
  & PropsHooks<ModelScheduleCardInjected['hooks']>

/** Day filters in display order. */
const DAYS: readonly ModelScheduleDays[] = ['all', 'weekdays', 'weekends']

/** Copy key of each day filter. */
const DAY_LABEL = {
  all: 'modelSchedule.days.all',
  weekdays: 'modelSchedule.days.weekdays',
  weekends: 'modelSchedule.days.weekends',
} as const satisfies Record<ModelScheduleDays, string>

/**
 * Render the master switch, the IANA zone field, and one editable row per window.
 * @param props - locale seat, rows snapshot, and the row actions.
 * @returns the settings rows.
 */
export function ModelScheduleCard({
  useModelSchedule, setEnabled, setTimeZone, updateWindow, addWindow, removeWindow, t,
}: ModelScheduleCardProps) {
  const schedule = useModelSchedule(value => value)
  const [zone, setZone] = useState<string | null>(null)
  const zoneId = useId()
  const commitZone = useCallback((event: { currentTarget: HTMLInputElement }): void => {
    setTimeZone(event.currentTarget.value)
    setZone(null)
  }, [setTimeZone])
  const locked = !schedule.writable || schedule.saving
  return (
    <div className={css.wrap}>
      <div className={css.row}>
        <div className={css.text}>
          <div className={css.title}>{t('modelSchedule.title')}</div>
          <div className={css.description}>{t('modelSchedule.description')}</div>
          {schedule.failed && <div className={css.error} role="alert">{t('modelSchedule.error')}</div>}
        </div>
        <Switch
          checked={schedule.enabled}
          disabled={locked}
          label={t('modelSchedule.title')}
          onChange={setEnabled}
        />
      </div>
      <div className={css.row}>
        <label className={css.text} htmlFor={zoneId}>
          <span className={css.title}>{t('modelSchedule.timeZone')}</span>
          <span className={css.description}>{t('modelSchedule.timeZone.description')}</span>
        </label>
        <input
          id={zoneId}
          className={css.field}
          type="text"
          spellCheck={false}
          autoComplete="off"
          disabled={locked}
          value={zone ?? schedule.timeZone}
          onChange={(event) => { setZone(event.currentTarget.value) }}
          onBlur={commitZone}
        />
      </div>
      <div className={css.row}>
        <div className={css.text}>
          <div className={css.title}>{t('modelSchedule.windows')}</div>
          <div className={css.description}>{t('modelSchedule.windows.description')}</div>
        </div>
        <button
          type="button"
          className={css.action}
          disabled={locked || schedule.catalogStatus !== 'ready'}
          onClick={addWindow}
        >
          {t('modelSchedule.add')}
        </button>
      </div>
      {schedule.windows.length === 0
        ? <div className={css.empty}>{t('modelSchedule.empty')}</div>
        : schedule.windows.map((window, index) => (
          // A stored window carries no durable identity; its position is what the row edits.
          <div className={css.window} key={index}>
            <WindowRow
              window={window}
              index={index}
              locked={locked}
              providers={schedule.providers}
              updateWindow={updateWindow}
              removeWindow={removeWindow}
              t={t}
            />
          </div>
        ))}
    </div>
  )
}

/**
 * Render one window's clock, day filter, route, and remove action.
 * @param props - the window, its position, the catalog, and the row actions.
 * @returns the window row.
 */
function WindowRow({ window, index, locked, providers, updateWindow, removeWindow, t }: {
  window: ModelScheduleWindowSettings
  index: number
  locked: boolean
  providers: readonly ModelScheduleProviderView[]
  updateWindow: ModelScheduleCardInjected['updateWindow']
  removeWindow: ModelScheduleCardInjected['removeWindow']
  t: PropsLocale<'settings'>['t']
}) {
  const advertised = providers.find(provider => provider.id === window.provider)
  const advertisedModels = advertised?.models ?? []
  // A stored route the catalog no longer advertises stays selectable, so the row can name what it holds.
  const providerOptions: readonly { id: string; name: string }[] = providers.some(provider => provider.id === window.provider)
    ? providers
    : [...providers, { id: window.provider, name: window.provider }]
  const modelOptions: readonly { id: string; name: string }[] = advertisedModels.some(model => model.id === window.model)
    ? advertisedModels
    : [...advertisedModels, { id: window.model, name: window.model }]
  return (
    <div className={css.fields}>
      <label className={css.fieldLabel}>
        <span className={css.caption}>{t('modelSchedule.start')}</span>
        <input
          className={css.field}
          type="time"
          disabled={locked}
          value={window.start}
          onChange={(event) => { updateWindow(index, { start: event.currentTarget.value }) }}
        />
      </label>
      <label className={css.fieldLabel}>
        <span className={css.caption}>{t('modelSchedule.end')}</span>
        <input
          className={css.field}
          type="time"
          disabled={locked}
          value={window.end}
          onChange={(event) => { updateWindow(index, { end: event.currentTarget.value }) }}
        />
      </label>
      <label className={css.fieldLabel}>
        <span className={css.caption}>{t('modelSchedule.days')}</span>
        <select
          className={css.field}
          disabled={locked}
          value={window.days}
          onChange={(event) => { updateWindow(index, { days: event.currentTarget.value as ModelScheduleDays }) }}
        >
          {DAYS.map(days => <option key={days} value={days}>{t(DAY_LABEL[days])}</option>)}
        </select>
      </label>
      <label className={css.fieldLabel}>
        <span className={css.caption}>{t('modelSchedule.provider')}</span>
        <select
          className={css.field}
          disabled={locked}
          value={window.provider}
          onChange={(event) => {
            const provider = providers.find(candidate => candidate.id === event.currentTarget.value)
            updateWindow(index, { provider: event.currentTarget.value, model: provider?.models[0]?.id ?? '' })
          }}
        >
          {providerOptions.map(provider => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
        </select>
      </label>
      <label className={css.fieldLabel}>
        <span className={css.caption}>{t('modelSchedule.model')}</span>
        <select
          className={css.field}
          disabled={locked}
          value={window.model}
          onChange={(event) => { updateWindow(index, { model: event.currentTarget.value }) }}
        >
          {modelOptions.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
        </select>
      </label>
      <button type="button" className={css.action} disabled={locked} onClick={() => { removeWindow(index) }}>
        {t('modelSchedule.remove')}
      </button>
    </div>
  )
}
