/** Shared paths, version, and logging helpers for the server packaging scripts. */

import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** `apps/server`. */
export const SERVER_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))

/** Repository root. */
export const REPO_ROOT = resolve(SERVER_ROOT, '..', '..')

/** Directory holding downloaded and assembled build inputs. */
export function cacheDirectory(env = process.env) {
  return env.DSH_SERVER_CACHE === undefined ? join(SERVER_ROOT, '.cache') : resolve(env.DSH_SERVER_CACHE)
}

/** Directory holding release artifacts; `/releases/` is ignored by git. */
export function releasesDirectory(env = process.env) {
  return env.DSH_SERVER_RELEASES === undefined ? join(REPO_ROOT, 'releases') : resolve(env.DSH_SERVER_RELEASES)
}

/**
 * Read a JSON file.
 * @param path - JSON file path.
 * @returns Parsed value.
 */
export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

/**
 * Resolve the release version: an explicit flag, then the environment, then this package's version.
 * @param override - Version named on the command line.
 * @param env - Process environment.
 * @returns Version used in artifact names and package metadata.
 */
export function releaseVersion(override, env = process.env) {
  const version = override ?? env.DSH_SERVER_VERSION ?? readJson(join(SERVER_ROOT, 'package.json')).version
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/u.test(version)) {
    throw new Error(`server packaging: invalid release version ${JSON.stringify(version)}`)
  }
  return version
}

/**
 * Path of one release artifact.
 * @param version - Release version.
 * @param filename - Artifact filename.
 * @param env - Process environment.
 * @returns Absolute artifact path.
 */
export function artifactPath(version, filename, env = process.env) {
  return join(releasesDirectory(env), version, filename)
}

/**
 * Report a packaging step on stdout.
 * @param scope - Short step scope such as `deb` or `msi`.
 * @param message - Human-readable progress line.
 */
export function log(scope, message) {
  console.log(`[${scope}] ${message}`)
}

/**
 * Format a byte count for progress output.
 * @param bytes - Byte count.
 * @returns Human-readable size.
 */
export function formatBytes(bytes) {
  if (bytes < 1024) return `${String(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`
}

/**
 * Require a file built by the repository build before packaging reads it.
 * @param path - Expected file.
 * @param hint - Command that produces it.
 */
export function requireFile(path, hint) {
  if (!existsSync(path)) throw new Error(`server packaging: missing ${path}; run \`${hint}\` first`)
}
