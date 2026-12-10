/** Verified downloads and extraction shared by the Debian and MSI packaging scripts. */

import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { x as extractTar } from 'tar'
import extractZip from 'extract-zip'

const DOWNLOAD_TIMEOUT = 300_000

async function fetchBytes(url) {
  const timeout = Number(process.env.DSH_RESOURCE_DOWNLOAD_TIMEOUT_MS ?? String(DOWNLOAD_TIMEOUT))
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 2_147_483_647) {
    throw new Error('DSH_RESOURCE_DOWNLOAD_TIMEOUT_MS must be an integer from 1 to 2147483647')
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(timeout) })
  if (!response.ok) throw new Error(`download: ${String(response.status)} ${url}`)
  return Buffer.from(await response.arrayBuffer())
}

/**
 * Download a file into the cache and require its SHA-256 digest.
 * @param url - Download URL.
 * @param sha256 - Expected lowercase hexadecimal digest.
 * @param cacheDirectory - Directory holding verified downloads.
 * @param filename - Cached filename.
 * @returns Path of the verified file.
 */
export async function downloadVerified(url, sha256, cacheDirectory, filename) {
  mkdirSync(cacheDirectory, { recursive: true })
  const destination = join(cacheDirectory, filename)
  if (existsSync(destination)) {
    const cached = createHash('sha256').update(readFileSync(destination)).digest('hex')
    if (cached === sha256) return destination
    rmSync(destination, { force: true })
  }
  const bytes = await fetchBytes(url)
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (actual !== sha256) throw new Error(`download: checksum mismatch for ${url}: expected ${sha256}, got ${actual}`)
  const temporary = `${destination}.${String(process.pid)}.part`
  try {
    writeFileSync(temporary, bytes)
    renameSync(temporary, destination)
  } finally {
    rmSync(temporary, { force: true })
  }
  return destination
}

/**
 * Pin the Node release used by the server payloads.
 * @param repoRoot - Repository root.
 * @returns Version from the primary-runtime lock.
 */
export function nodeVersion(repoRoot) {
  const lock = JSON.parse(readFileSync(join(repoRoot, 'scripts', 'primary-runtime', 'lock.json'), 'utf8'))
  if (typeof lock.nodeVersion !== 'string') throw new Error('server packaging: primary-runtime lock has no nodeVersion')
  return lock.nodeVersion
}

/**
 * Read the SHA-256 digest of one Node release archive from the official SHASUMS256.txt.
 * @param version - Node version.
 * @param filename - Archive filename inside the release directory.
 * @returns Lowercase hexadecimal digest.
 */
export async function nodeArchiveDigest(version, filename) {
  const text = (await fetchBytes(`https://nodejs.org/dist/v${version}/SHASUMS256.txt`)).toString('utf8')
  const line = text.split(/\r?\n/u).find(entry => entry.trim().endsWith(`  ${filename}`))
  const digest = line?.trim().split(/\s+/u)[0]
  if (digest === undefined || !/^[0-9a-f]{64}$/u.test(digest)) {
    throw new Error(`download: SHASUMS256.txt has no digest for ${filename}`)
  }
  return digest
}

async function extractLinuxNode(archive, destination) {
  const staging = mkdtempSync(join(tmpdir(), 'dsh-server-node-'))
  try {
    await extractTar({ file: archive, cwd: staging, strip: 1, filter: path => path.endsWith('/bin/node') || path.endsWith('/LICENSE') })
    mkdirSync(join(destination, 'bin'), { recursive: true })
    copyFileSync(join(staging, 'bin', 'node'), join(destination, 'bin', 'node'))
    copyFileSync(join(staging, 'LICENSE'), join(destination, 'LICENSE'))
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

async function extractWindowsNode(archive, destination) {
  const staging = mkdtempSync(join(tmpdir(), 'dsh-server-node-'))
  try {
    await extractZip(archive, { dir: staging })
    // The official Windows archive unpacks into a top-level `node-v<version>-win-x64/` folder.
    const root = readdirSync(staging).map(name => join(staging, name))
      .find(entry => statSync(entry).isDirectory() && existsSync(join(entry, 'node.exe'))) ?? staging
    copyFileSync(join(root, 'node.exe'), join(destination, 'node.exe'))
    copyFileSync(join(root, 'LICENSE'), join(destination, 'LICENSE'))
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

/**
 * Ensure one verified Node distribution is extracted in the cache.
 * @param options - Archive and cache inputs.
 * @param options.version - Node version.
 * @param options.platform - `linux-x64` or `win-x64`.
 * @param options.cacheDirectory - Download cache.
 * @returns Directory holding the interpreter and its LICENSE.
 */
export async function ensureNodeDistribution({ version, platform, cacheDirectory }) {
  const filename = platform === 'linux-x64' ? `node-v${version}-linux-x64.tar.gz` : `node-v${version}-win-x64.zip`
  const destination = join(cacheDirectory, 'node', `${platform}-v${version}`)
  const marker = join(destination, '.complete')
  // A completed cache entry already carries the verified digest, so a rebuild
  // needs no network when the release is unpublished or the host is offline.
  if (existsSync(marker)) return destination
  const digest = await nodeArchiveDigest(version, filename)
  const archive = await downloadVerified(`https://nodejs.org/dist/v${version}/${filename}`, digest, cacheDirectory, filename)
  rmSync(destination, { recursive: true, force: true })
  mkdirSync(destination, { recursive: true })
  if (platform === 'linux-x64') await extractLinuxNode(archive, destination)
  else await extractWindowsNode(archive, destination)
  writeFileSync(marker, `${digest}\n`)
  return destination
}

/**
 * Copy a directory tree over a destination that must not exist yet.
 * @param source - Existing directory.
 * @param destination - New directory path.
 */
export function copyTree(source, destination) {
  rmSync(destination, { recursive: true, force: true })
  mkdirSync(destination, { recursive: true })
  cpSync(source, destination, { recursive: true })
}

