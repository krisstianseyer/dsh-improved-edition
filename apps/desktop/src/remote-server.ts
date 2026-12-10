/** Persisted choice between a local workspace and a remote DSH server. */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** Where the shell's workspace comes from on this launch. */
export type RemoteMode =
  | { readonly kind: 'local' }
  | { readonly kind: 'remote'; readonly url: string }

/** File name under Electron `userData` holding the remembered workspace choice. */
const FILE_NAME = 'remote-server.json'

/**
 * Normalize a user-entered server address into an origin.
 * @param value - address text, with or without a scheme and path.
 * @returns `http(s)://host[:port]` with no trailing slash.
 * @throws when the value names no reachable HTTP(S) origin.
 */
export function normalizeRemoteUrl(value: string): string {
  const trimmed = value.trim()
  if (trimmed === '') throw new Error('the server address is empty')
  // Only scheme:// marks an explicit scheme; host:port would otherwise read as one.
  // Only an explicit `scheme://` counts; a bare `host:port` would otherwise
  // parse as a scheme.
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed) ? trimmed : `http://${trimmed}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    throw new Error(`"${value}" is not a usable server address`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('the server address must start with http:// or https://')
  }
  if (url.username !== '' || url.password !== '') {
    throw new Error('the server address must not embed credentials')
  }
  if (url.hostname === '') throw new Error('the server address names no host')
  return url.origin
}

/**
 * Resolve the launch mode from an environment, arguments, and the stored file.
 * Precedence is explicit CLI flag, then environment, then the stored choice.
 * @param options - Invocation inputs.
 * @param options.argv - Process arguments, already freed of the executable and script.
 * @param options.environment - Ambient environment.
 * @param options.stored - The remembered mode, when the file holds one.
 * @returns the chosen mode, or `undefined` when the shell should ask.
 */
export function resolveLaunchMode(options: {
  readonly argv: readonly string[]
  readonly environment: NodeJS.ProcessEnv
  readonly stored: RemoteMode | undefined
}): RemoteMode | undefined {
  for (let index = 0; index < options.argv.length; index += 1) {
    const argument = options.argv[index]
    if (argument === undefined) continue
    if (argument === '--remote') {
      const value = options.argv[index + 1]
      if (value === undefined) throw new Error('--remote requires a server address')
      return { kind: 'remote', url: normalizeRemoteUrl(value) }
    }
    if (argument.startsWith('--remote=')) return { kind: 'remote', url: normalizeRemoteUrl(argument.slice('--remote='.length)) }
    if (argument === '--local') return { kind: 'local' }
  }
  const fromEnvironment = options.environment.DSH_REMOTE_SERVER
  if (fromEnvironment !== undefined && fromEnvironment.trim() !== '') {
    return { kind: 'remote', url: normalizeRemoteUrl(fromEnvironment) }
  }
  return options.stored
}

/**
 * Read and write the remembered workspace choice beside the shell's other settings.
 *
 * A missing file yields `undefined`; a malformed file yields `undefined` as well,
 * so a corrupted preference reopens the chooser instead of blocking startup.
 */
export class RemoteServerStore {
  private readonly path: string

  /**
   * @param userData - Electron `userData` directory.
   */
  constructor(userData: string) {
    this.path = join(userData, FILE_NAME)
  }

  /**
   * Read the stored choice.
   * @returns the remembered mode, or `undefined` when absent or unreadable.
   */
  async read(): Promise<RemoteMode | undefined> {
    let text: string
    try {
      text = await readFile(this.path, 'utf8')
    } catch {
      return undefined
    }
    try {
      const parsed: unknown = JSON.parse(text)
      if (typeof parsed !== 'object' || parsed === null) return undefined
      const mode: unknown = Reflect.get(parsed, 'mode')
      if (mode === 'local') return { kind: 'local' }
      const url: unknown = Reflect.get(parsed, 'url')
      if (mode === 'remote' && typeof url === 'string') {
        return { kind: 'remote', url: normalizeRemoteUrl(url) }
      }
      return undefined
    } catch {
      return undefined
    }
  }

  /**
   * Remember one choice.
   * @param mode - mode to persist.
   */
  async write(mode: RemoteMode): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true })
    const document = mode.kind === 'local'
      ? { mode: 'local' as const }
      : { mode: 'remote' as const, url: mode.url }
    await writeFile(this.path, `${JSON.stringify(document, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  }

  /** Forget the choice so the next launch asks again. */
  async clear(): Promise<void> {
    await rm(this.path, { force: true })
  }
}



