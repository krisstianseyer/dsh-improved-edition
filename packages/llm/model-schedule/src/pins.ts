/**
 * Plugin-owned pin file: Session identity to the route the person chose.
 *
 * The document is the only durable record of a pin, so a manual edit, a
 * deleted entry, or a deleted file all mean "not pinned" after the next load.
 *
 * @module @deepseek-ai/dsh-llm-model-schedule/pins
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'

/** Document version written by this plugin; any other version refuses to load. */
const PINS_VERSION = 1

/** Parsed contents of the pin file. */
export interface ModelSchedulePinsDocument {
  /** Document version of this plugin's pin file. */
  version: typeof PINS_VERSION
  /** Session id to pinned route key (see `routeKey`). */
  pins: Record<string, string>
}

/** Whether a decoded value is a non-array object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Read the `code` of a filesystem rejection, or undefined for any other failure. */
function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  return typeof error.code === 'string' ? error.code : undefined
}

/**
 * Resolve the pin file location.
 * @param configured - explicit path from configuration; an empty value uses the Harness home.
 * @returns the absolute pin file path, `$DSH_HOME/model-schedule.json` by default.
 */
export function pinsPath(configured: string | undefined): string {
  return configured !== undefined && configured.trim().length > 0
    ? resolve(configured)
    : dshHomePath('model-schedule.json')
}

/**
 * Decode the pin file text.
 * @param path - file the text came from, named in the failure.
 * @param text - complete file contents.
 * @returns the Session id to route key map.
 * @throws when the text is not this plugin's pin document.
 */
function decodePins(path: string, text: string): Record<string, string> {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error: unknown) {
    throw new Error(`model-schedule: ${path} is not valid JSON`, { cause: error })
  }
  if (!isRecord(parsed) || parsed.version !== PINS_VERSION || !isRecord(parsed.pins)) {
    throw new Error(`model-schedule: ${path} is not a version ${PINS_VERSION} pin document with a "pins" object`)
  }
  const pins: Record<string, string> = {}
  for (const [sessionId, route] of Object.entries(parsed.pins)) {
    if (typeof route !== 'string') {
      throw new Error(`model-schedule: ${path} holds a non-string pin for session "${sessionId}"`)
    }
    pins[sessionId] = route
  }
  return pins
}

/**
 * Read the pins an earlier run recorded.
 * @param path - absolute pin file path.
 * @returns the Session id to route key map, empty when the file does not exist.
 * @throws when the file exists but cannot be read or decoded.
 */
export function readPins(path: string): Record<string, string> {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error: unknown) {
    if (errorCode(error) === 'ENOENT') return {}
    throw new Error(`model-schedule: cannot read ${path}`, { cause: error })
  }
  return decodePins(path, text)
}

/**
 * Replace the pin file in one atomic step, preserving its private mode.
 * @param path - absolute pin file path.
 * @param pins - complete Session id to route key map to store.
 * @returns fulfillment after the replacement commits.
 */
export async function writePins(path: string, pins: Readonly<Record<string, string>>): Promise<void> {
  const document: ModelSchedulePinsDocument = { version: PINS_VERSION, pins: { ...pins } }
  await writeFileAtomic(path, `${JSON.stringify(document, undefined, 2)}\n`, { mode: 0o600, dirMode: 0o700 })
}
