/**
 * Editor of the Host `model-schedule` settings namespace: the master switch, the
 * IANA zone the windows are judged in, and the window list. Window routes are
 * offered from the live model catalog, so a saved window never names a route
 * the Host does not advertise.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ModelProviderGroup } from '@deepseek-ai/dsh-api-settings-controller/types'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'

/** Settings namespace registered by the Host model-schedule plugin. */
export const MODEL_SCHEDULE_NS = 'model-schedule'

/** Day filters the Host schema accepts. */
export type ModelScheduleDays = 'all' | 'weekdays' | 'weekends'

/** One window as the settings document stores it. */
export type ModelScheduleWindowSettings = {
  days: ModelScheduleDays
  start: string
  end: string
  provider: string
  model: string
  reasoningEffort?: string
}

/** Live values of the `model-schedule` settings namespace. */
export interface ModelScheduleSettings {
  enabled: boolean
  timeZone: string
  windows: ModelScheduleWindowSettings[]
}

/** One provider route offered by the live catalog. */
export interface ModelScheduleProviderView {
  id: string
  name: string
  models: readonly { id: string; name: string }[]
}

/** State rendered by the automatic model switching rows. */
export interface ModelScheduleCardState {
  /** Whether the Host serves the namespace and its first value arrived. */
  available: boolean
  /** Whether the Host document accepts writes. */
  writable: boolean
  enabled: boolean
  timeZone: string
  windows: readonly ModelScheduleWindowSettings[]
  /** Catalog providers; a stored route the catalog dropped stays selectable from the row. */
  providers: readonly ModelScheduleProviderView[]
  catalogStatus: 'idle' | 'loading' | 'ready' | 'error'
  /** A write is in flight. */
  saving: boolean
  /** The latest write failed, or the zone the person typed is not a zone the browser knows. */
  failed: boolean
}

/** Registration-side face of the automatic model switching rows. */
export interface ModelScheduleCardInjected {
  hooks: {
    /** Rows snapshot bound by the renderer as useModelSchedule. */
    modelSchedule: SnapshotStore<ModelScheduleCardState>
  }
  /** Write the master switch. */
  setEnabled: (enabled: boolean) => void
  /** Write the zone the windows are judged in; an unknown zone is reported, not stored. */
  setTimeZone: (timeZone: string) => void
  /** Replace one window's fields. */
  updateWindow: (index: number, changes: Partial<ModelScheduleWindowSettings>) => void
  /** Append a window over the first catalog route. */
  addWindow: () => void
  /** Remove one window. */
  removeWindow: (index: number) => void
}

/**
 * Whether the browser knows one IANA zone.
 * @param timeZone - candidate zone name.
 * @returns whether `Intl` accepts it as a time zone.
 */
export function isTimeZone(timeZone: string): boolean {
  if (timeZone.length === 0) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch (error: unknown) {
    // Intl rejects an unknown zone with a RangeError, which the caller reports.
    return !(error instanceof RangeError)
  }
}

/** Bridges the shared configuration form and the live catalog onto the rows. */
export class ModelScheduleCardController {
  private providers: readonly ModelScheduleProviderView[] = []
  private catalogStatus: ModelScheduleCardState['catalogStatus'] = 'idle'
  private saving = false
  private failed = false
  private disposed = false
  /** Read through a getter so a later check is not narrowed to the constructor value. */
  private get terminal(): boolean {
    return this.disposed
  }
  private readonly store: SnapshotStore<ModelScheduleCardState>
  private readonly unsubscribe: () => void

  /**
   * @param scope - bound `model-schedule` configuration form owned by ui-settings.
   * @param ctx - this plugin's context, whose `remote.models` namespace answers the catalog.
   */
  constructor(
    private readonly scope: ConfigForm<ModelScheduleSettings>,
    private readonly ctx: ClientContext,
  ) {
    this.store = createSnapshotStore(this.projection())
    this.unsubscribe = scope.subscribe(() => {
      if (this.catalogWanted()) void this.loadCatalog()
      this.publish()
    })
    if (this.catalogWanted()) void this.loadCatalog()
  }

  /** Stop observing settings and suppress late catalog settlements. */
  dispose(): void {
    this.disposed = true
    this.unsubscribe()
  }

  /**
   * Build the renderer face for the rows.
   * @returns the rows snapshot and their edit actions.
   */
  inject(): ModelScheduleCardInjected {
    return {
      hooks: { modelSchedule: this.store },
      setEnabled: (enabled) => { void this.write([{ op: 'set', path: ['enabled'], value: enabled }]) },
      setTimeZone: (timeZone) => { void this.setTimeZone(timeZone) },
      updateWindow: (index, changes) => { void this.updateWindow(index, changes) },
      addWindow: () => { void this.addWindow() },
      removeWindow: (index) => { void this.removeWindow(index) },
    }
  }

  /** The catalog is only read once the form serves a value. */
  private catalogWanted(): boolean {
    return this.catalogStatus === 'idle' && this.scope.getSnapshot().status === 'ready'
  }

  private currentWindows(): ModelScheduleWindowSettings[] {
    return this.scope.getSnapshot().value?.windows.map(window => ({ ...window })) ?? []
  }

  private async setTimeZone(timeZone: string): Promise<void> {
    const trimmed = timeZone.trim()
    if (this.scope.getSnapshot().value?.timeZone === trimmed) return
    if (!isTimeZone(trimmed)) {
      this.failed = true
      this.publish()
      return
    }
    await this.write([{ op: 'set', path: ['timeZone'], value: trimmed }])
  }

  private async updateWindow(index: number, changes: Partial<ModelScheduleWindowSettings>): Promise<void> {
    const windows = this.currentWindows()
    const window = windows[index]
    if (window === undefined) return
    windows[index] = { ...window, ...changes }
    await this.write([{ op: 'set', path: ['windows'], value: windows }])
  }

  private async addWindow(): Promise<void> {
    const route = this.providers[0]?.models[0]
    const window: ModelScheduleWindowSettings = {
      days: 'weekdays',
      start: '09:00',
      end: '18:00',
      provider: this.providers[0]?.id ?? '',
      model: route?.id ?? '',
    }
    await this.write([{ op: 'set', path: ['windows'], value: [...this.currentWindows(), window] }])
  }

  private async removeWindow(index: number): Promise<void> {
    const windows = this.currentWindows()
    if (windows[index] === undefined) return
    windows.splice(index, 1)
    await this.write([{ op: 'set', path: ['windows'], value: windows }])
  }

  private async write(ops: Parameters<ConfigForm<ModelScheduleSettings>['mutate']>[0]): Promise<void> {
    if (this.disposed || !this.scope.getSnapshot().writable || this.saving) return
    this.saving = true
    this.failed = false
    this.publish()
    try {
      const accepted = await this.scope.mutate(ops)
      if (this.terminal) return
      this.failed = !accepted
    } catch {
      if (this.terminal) return
      // A transport failure leaves the Host value unknown; the error line reports it.
      this.failed = true
    } finally {
      if (!this.terminal) {
        this.saving = false
        this.publish()
      }
    }
  }

  private async loadCatalog(): Promise<void> {
    if (this.disposed || this.catalogStatus === 'loading') return
    this.catalogStatus = 'loading'
    this.publish()
    const response = await this.ctx.remote.models.catalog()
    if (this.terminal) return
    if (response.ok) {
      this.providers = response.value.groups.map((group: ModelProviderGroup) => ({
        id: group.id,
        name: group.name,
        models: group.models.map(model => ({ id: model.id, name: model.name })),
      }))
      this.catalogStatus = 'ready'
    } else {
      this.catalogStatus = 'error'
    }
    this.publish()
  }

  private projection(): ModelScheduleCardState {
    const snapshot = this.scope.getSnapshot()
    return {
      available: snapshot.status === 'ready',
      writable: snapshot.writable,
      enabled: snapshot.value?.enabled ?? false,
      timeZone: snapshot.value?.timeZone ?? '',
      windows: snapshot.value?.windows ?? [],
      providers: this.providers,
      catalogStatus: this.catalogStatus,
      saving: this.saving,
      failed: this.failed,
    }
  }

  private publish(): void {
    this.store.set(this.projection())
  }
}





