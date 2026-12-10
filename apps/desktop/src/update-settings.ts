/** Channel-specific unlock, default, and failure policy over the shared shell settings document. */
import { appendFileSync } from 'node:fs'
import { DESKTOP_SETTINGS_VERSION, DesktopSettingsFile, DesktopSettingsFileError } from './settings-file.ts'
import type { DesktopUpdateChannel } from './update-channel.ts'

/** Config generation reported on feed metadata requests; 0 denotes missing, unmigrated, or suspended settings. */
export type DesktopUpdateConfigVersion = '0' | typeof DESKTOP_SETTINGS_VERSION

/** Invalid explicit fields suspend ordinary updates; only an unlocked installation may select nightly. */
export type DesktopUpdateSettingsResult =
  | {
    kind: 'ready'
    channel: DesktopUpdateChannel
    unlocked: boolean
    configVersion: DesktopUpdateConfigVersion
  }
  | { kind: 'error'; error: DesktopSettingsFileError }

/** Automatic update-check preferences with their defaults. */
export interface DesktopUpdateSchedulePreferences {
  readonly autoCheck: boolean
  readonly intervalMinutes: number
}

/** Defaults used when the file predates these preferences. */
export const DEFAULT_UPDATE_SCHEDULE: DesktopUpdateSchedulePreferences = { autoCheck: true, intervalMinutes: 10 }

/** No file watching; loading and explicit UI saves share shell storage and validation. */
export class DesktopUpdateSettings {
  private readonly file: DesktopSettingsFile
  readonly path: string

  /**
   * @param userData - Electron userData, independent of Host and DSH_HOME.
   * @param defaultChannel - Public channel used when the settings contain no selection.
   */
  constructor(userData: string, private readonly defaultChannel: 'stable' | 'develop' = 'stable') {
    this.file = new DesktopSettingsFile(userData)
    this.path = this.file.path
  }

  /** @returns Effective startup channel and unlock state, or an error requiring suspension; never creates a missing file. */
  async load(): Promise<DesktopUpdateSettingsResult> {
    const result = await this.file.read()
    if (result.kind === 'error') return result
    if (result.kind === 'missing') return { kind: 'ready', channel: this.defaultChannel, unlocked: false, configVersion: '0' }
    if (result.fields.channel.kind === 'invalid') return { kind: 'error', error: result.fields.channel.error }
    if (result.fields.channelUnlocked.kind === 'invalid') return { kind: 'error', error: result.fields.channelUnlocked.error }
    const configVersion: DesktopUpdateConfigVersion = result.document.version === DESKTOP_SETTINGS_VERSION
      ? DESKTOP_SETTINGS_VERSION : '0'
    const unlocked = configVersion === DESKTOP_SETTINGS_VERSION
      && result.fields.channelUnlocked.kind === 'valid'
      && result.fields.channelUnlocked.value
    const selected = result.fields.channel.kind === 'valid' ? result.fields.channel.value : this.defaultChannel
    const channel: DesktopUpdateChannel = selected === 'nightly' && !unlocked ? 'stable' : selected
    return { kind: 'ready', channel, unlocked, configVersion }
  }

  /**
   * Read automatic update-check preferences, falling back per field.
   * @returns Auto-check enabled and its interval in minutes.
   */
  async loadSchedule(): Promise<DesktopUpdateSchedulePreferences> {
    const result = await this.file.read()
    if (result.kind !== 'ready') return DEFAULT_UPDATE_SCHEDULE
    const autoCheck = result.fields.autoCheckUpdates.kind === 'valid'
      ? result.fields.autoCheckUpdates.value : DEFAULT_UPDATE_SCHEDULE.autoCheck
    const intervalMinutes = result.fields.checkIntervalMinutes.kind === 'valid'
      ? result.fields.checkIntervalMinutes.value : DEFAULT_UPDATE_SCHEDULE.intervalMinutes
    return { autoCheck, intervalMinutes }
  }

  /**
   * Persist automatic update-check preferences while preserving other fields.
   * @param preferences - Validated auto-check flag and interval.
   * @returns After the write completes.
   */
  async saveSchedule(preferences: DesktopUpdateSchedulePreferences): Promise<void> {
    await this.file.saveUpdates({
      autoCheckUpdates: preferences.autoCheck,
      checkIntervalMinutes: preferences.intervalMinutes,
    })
  }

  /**
   * Persist the selected channel and effective nightly unlock state while preserving other fields.
   * @param channel - Validated UI selection.
   * @param unlocked - Effective nightly eligibility, including an explicitly confirmed unlock.
   * @returns After a confirmed write, including logged lock-release failures.
   * Uncertain writes reject without retry; diagnostics are appended to settings.json.save.jsonl.
   */
  async save(channel: DesktopUpdateChannel, unlocked: boolean): Promise<void> {
    try { await this.file.saveUpdates({ channel, channelUnlocked: unlocked }) } catch (error) {
      if (!(error instanceof DesktopSettingsFileError) || error.problem.kind !== 'write') throw error
      const entry = {
        time: new Date().toISOString(),
        event: 'settings-save-failed',
        effect: error.problem.effect,
        path: this.path,
        reason: error.cause instanceof Error ? error.cause.message : String(error.cause),
      }
      try { appendFileSync(`${this.path}.save.jsonl`, `${JSON.stringify(entry)}\n`, { mode: 0o600, flush: true }) } catch (logError) {
        console.error('desktop settings: could not persist save warning', entry, logError)
      }
      if (error.problem.effect !== 'written') throw error
    }
  }
}
