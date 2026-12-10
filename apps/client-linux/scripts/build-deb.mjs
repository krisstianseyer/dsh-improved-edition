#!/usr/bin/env node
/**
 * Build the Debian package for the thin Linux desktop client.
 *
 * The package carries the official Electron Linux runtime for the version this repository pins,
 * the local Electron app, the desktop entry, the icon, and the launcher. The runtime zip is
 * downloaded once into `.cache/` and verified against Electron's published `SHASUMS256.txt`.
 */

import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createGzip, crc32, inflateRawSync } from 'node:zlib'

import { buildArArchive, renderControlFile, TarWriter } from '../../server/scripts/lib/deb-format.mjs'

/** `apps/client-linux`. */
const APP_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

/** Repository root. */
const REPO_ROOT = resolve(APP_ROOT, '..', '..')

const PACKAGE_NAME = 'dsh-client-linux'
const ARCHITECTURE = 'amd64'
const MAINTAINER = 'Krisstian Vega-Seyer'
const SECTION = 'x11'

const PACKAGING = join(APP_ROOT, 'packaging')
const CACHE = join(APP_ROOT, '.cache')
const WORK = join(CACHE, 'build')

/** Files that must stay executable inside the packaged runtime. */
const EXECUTABLE_FILES = new Set(['electron', 'chrome-sandbox', 'chrome_crashpad_handler'])

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50

/** Report a packaging step on stdout. @param scope - Short step scope. @param message - Progress line. */
function log(scope, message) {
  console.log(`[${scope}] ${message}`)
}

/** @param bytes - Byte count. @returns Human-readable size. */
function formatBytes(bytes) {
  if (bytes < 1024) return `${String(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`
}

/** @param path - JSON file. @returns Parsed value. */
function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

/**
 * @returns The Electron version `apps/desktop` pins, without a range prefix.
 */
function readElectronVersion() {
  const declared = readJson(join(REPO_ROOT, 'apps', 'desktop', 'package.json')).devDependencies?.electron
  const match = /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/u.exec(typeof declared === 'string' ? declared : '')
  if (match === null) throw new Error('electron: apps/desktop/package.json does not pin an Electron version')
  return match[1]
}

/** Electron runtime version shared by the download, verification, and cache paths. */
const ELECTRON_VERSION = readElectronVersion()

/**
 * @param zipPath - Archive to hash.
 * @returns Lowercase hex SHA-256 of the file.
 */
async function sha256(zipPath) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(zipPath)) hash.update(chunk)
  return hash.digest('hex')
}

/**
 * @param memberName - Release asset name.
 * @returns Its published SHA-256, or `undefined` when the manifest cannot be read.
 */
async function fetchPublishedDigest(memberName) {
  const url = `https://github.com/electron/electron/releases/download/v${ELECTRON_VERSION}/SHASUMS256.txt`
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    if (!response.ok) {
      log('deb', `SHASUMS256.txt unreachable (HTTP ${String(response.status)})`)
      return undefined
    }
    for (const line of (await response.text()).split('\n')) {
      const match = /^([0-9a-f]{64})\s+\*?(.+)$/u.exec(line.trim())
      if (match !== null && match[2] === memberName) return match[1]
    }
    log('deb', `warning: ${memberName} is not listed in SHASUMS256.txt`)
    return undefined
  } catch (error) {
    log('deb', `SHASUMS256.txt unreachable (${error.message})`)
    return undefined
  }
}

/**
 * Download the pinned Linux runtime zip into the cache.
 * @param zipPath - Destination for the archive.
 */
async function downloadElectronZip(zipPath) {
  const url = `https://github.com/electron/electron/releases/download/v${ELECTRON_VERSION}/electron-v${ELECTRON_VERSION}-linux-x64.zip`
  log('deb', `downloading ${url}`)
  const started = Date.now()
  const partial = `${zipPath}.part`
  try {
    const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30 * 60_000) })
    if (!response.ok || response.body === null) throw new Error(`HTTP ${String(response.status)}`)
    await pipeline(Readable.fromWeb(response.body), createWriteStream(partial))
  } catch (error) {
    rmSync(partial, { force: true })
    throw new Error(`electron: cannot download ${url}: ${error.message}. Rerun where GitHub is reachable, or place the zip at ${zipPath}.`)
  }
  renameSync(partial, zipPath)
  const seconds = ((Date.now() - started) / 1000).toFixed(1)
  log('deb', `downloaded ${formatBytes(statSync(zipPath).size)} in ${seconds}s`)
}

/**
 * Ensure a cached, verified Linux runtime zip.
 * @param options - Cache options.
 * @param options.refresh - Redownload the zip even when it is cached.
 * @returns Path of the verified zip.
 */
async function ensureElectronZip({ refresh }) {
  const zipName = `electron-v${ELECTRON_VERSION}-linux-x64.zip`
  const zipPath = join(CACHE, 'electron', zipName)
  const digestPath = `${zipPath}.sha256`
  mkdirSync(dirname(zipPath), { recursive: true })
  if (refresh) {
    rmSync(zipPath, { force: true })
    rmSync(digestPath, { force: true })
  }

  const downloaded = !existsSync(zipPath)
  if (downloaded) await downloadElectronZip(zipPath)
  else log('deb', `using cached ${zipName}`)

  const published = await fetchPublishedDigest(zipName)
  const recorded = existsSync(digestPath) ? readFileSync(digestPath, 'utf8').split(/\s+/u)[0] : undefined
  const actual = await sha256(zipPath)

  if (published !== undefined) {
    if (published !== actual) {
      rmSync(zipPath, { force: true })
      throw new Error(`electron: SHA-256 mismatch for ${zipName}: published ${published}, local ${actual}. The zip was removed; rerun to download it again.`)
    }
    writeFileSync(digestPath, `${actual}  ${zipName}\n`)
    log('deb', `verified ${zipName} against Electron's published SHASUMS256.txt`)
    return zipPath
  }
  if (recorded !== undefined) {
    if (recorded !== actual) {
      rmSync(zipPath, { force: true })
      throw new Error(`electron: SHA-256 mismatch for ${zipName}: recorded ${recorded}, local ${actual}. The zip was removed; rerun to download it again.`)
    }
    log('deb', `SHASUMS256.txt was unreachable; verified ${zipName} against the digest recorded beside the cache`)
    return zipPath
  }
  if (downloaded) {
    throw new Error(`electron: ${zipName} was downloaded but SHASUMS256.txt is unreachable, so it cannot be verified. Rerun where GitHub is reachable.`)
  }
  log('deb', `warning: SHASUMS256.txt is unreachable and no digest is recorded; using the cached ${zipName} unverified`)
  return zipPath
}

/**
 * Read every file record of a zip archive.
 * @param zipPath - Archive path.
 * @returns Entry names, contents, and Unix modes.
 */
function readZipEntries(zipPath) {
  const archive = readFileSync(zipPath)
  let end = -1
  const lowest = Math.max(0, archive.length - 65_557)
  for (let offset = archive.length - 22; offset >= lowest; offset -= 1) {
    if (archive.readUInt32LE(offset) === EOCD_SIGNATURE) {
      end = offset
      break
    }
  }
  if (end === -1) throw new Error(`zip: cannot find the central directory of ${zipPath}`)

  const entryCount = archive.readUInt16LE(end + 10)
  let cursor = archive.readUInt32LE(end + 16)
  const entries = []
  for (let index = 0; index < entryCount; index += 1) {
    if (archive.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) throw new Error(`zip: malformed central directory at ${String(cursor)}`)
    const madeBy = archive.readUInt16LE(cursor + 4)
    const method = archive.readUInt16LE(cursor + 10)
    const checksum = archive.readUInt32LE(cursor + 16)
    const compressedSize = archive.readUInt32LE(cursor + 20)
    const uncompressedSize = archive.readUInt32LE(cursor + 24)
    const nameLength = archive.readUInt16LE(cursor + 28)
    const extraLength = archive.readUInt16LE(cursor + 30)
    const commentLength = archive.readUInt16LE(cursor + 32)
    const externalAttributes = archive.readUInt32LE(cursor + 38)
    const localOffset = archive.readUInt32LE(cursor + 42)
    const name = archive.toString('utf8', cursor + 46, cursor + 46 + nameLength)
    cursor += 46 + nameLength + extraLength + commentLength

    const unixMode = externalAttributes >>> 16
    if ((unixMode & 0o170000) === 0o120000) throw new Error(`zip: symbolic link ${name} is not supported`)
    if (archive.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) throw new Error(`zip: malformed local header for ${name}`)
    const dataStart = localOffset + 30 + archive.readUInt16LE(localOffset + 26) + archive.readUInt16LE(localOffset + 28)
    const stored = archive.subarray(dataStart, dataStart + compressedSize)
    let data
    if (method === 0) data = stored
    else if (method === 8) data = inflateRawSync(stored)
    else throw new Error(`zip: unsupported compression method ${String(method)} for ${name}`)
    if (data.length !== uncompressedSize) throw new Error(`zip: size mismatch for ${name}`)
    if (crc32(data) !== checksum) throw new Error(`zip: CRC mismatch for ${name}`)

    const declaredMode = (madeBy >> 8) === 3 && (unixMode & 0o777) !== 0 ? unixMode & 0o777 : 0o644
    const mode = EXECUTABLE_FILES.has(name.split('/').pop()) ? 0o755 : declaredMode & 0o111 ? declaredMode | 0o111 : 0o644
    entries.push({ name, data, mode })
  }
  return entries
}

/**
 * Extract the runtime beside the cache.
 * @param zipPath - Verified runtime zip.
 * @param destination - Extraction directory.
 * @returns Installed file paths, sizes, and modes relative to the destination.
 */
function extractRuntime(zipPath, destination) {
  rmSync(destination, { recursive: true, force: true })
  mkdirSync(destination, { recursive: true })
  const files = []
  for (const entry of readZipEntries(zipPath)) {
    if (entry.name.startsWith('/') || entry.name.split('/').includes('..')) throw new Error(`zip: unsafe member path ${entry.name}`)
    if (entry.name.endsWith('/')) continue
    const target = join(destination, ...entry.name.split('/'))
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, entry.data)
    files.push({ path: entry.name, size: entry.data.length, mode: entry.mode })
  }
  for (const required of ['electron', 'chrome-sandbox']) {
    if (!files.some(file => file.path === required)) throw new Error(`electron: the Linux runtime zip is missing ${required}`)
  }
  return files
}

/** @param path - Host path. @returns The path with forward slashes. */
function posix(path) {
  return path.split(sep).join('/')
}

/** @param source - File to gzip. @param destination - Tar-free archive destination. */
async function gzipFile(source, destination) {
  await pipeline(createReadStream(source), createGzip({ level: 9 }), createWriteStream(destination))
}

async function main() {
  const { values } = parseArgs({
    options: {
      version: { type: 'string' },
      refresh: { type: 'boolean', default: false },
    },
    allowPositionals: false,
  })
  const version = values.version ?? readJson(join(APP_ROOT, 'package.json')).version
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+/u.test(version)) throw new Error(`build: invalid version ${JSON.stringify(version)}`)

  log('deb', `${PACKAGE_NAME} ${version} for Electron ${ELECTRON_VERSION}`)
  const zipPath = await ensureElectronZip({ refresh: values.refresh })
  const runtime = join(CACHE, 'electron', `electron-v${ELECTRON_VERSION}-linux-x64`)
  const runtimeFiles = extractRuntime(zipPath, runtime)
  log('deb', `electron runtime ${formatBytes(runtimeFiles.reduce((total, file) => total + file.size, 0))} in ${runtime}`)

  const desktopFile = join(PACKAGING, 'dsh-client.desktop')
  const iconFile = join(PACKAGING, 'icon.png')
  const wrapper = join(PACKAGING, 'dsh-client')
  const postinst = join(PACKAGING, 'postinst')
  const postrm = join(PACKAGING, 'postrm')
  for (const required of [desktopFile, iconFile, wrapper, postinst, postrm]) {
    if (!existsSync(required)) throw new Error(`build: missing packaging source ${required}`)
  }

  const work = join(WORK, version)
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })

  const installedFiles = [
    ...runtimeFiles.map(file => ({ path: `./opt/dsh-client/${file.path}`, source: join(runtime, ...file.path.split('/')), mode: file.mode })),
    { path: './opt/dsh-client/resources/app/package.json', source: join(APP_ROOT, 'package.json'), mode: 0o644 },
    { path: './opt/dsh-client/resources/app/src/main.mjs', source: join(APP_ROOT, 'src', 'main.mjs'), mode: 0o644 },
    { path: './opt/dsh-client/dsh-client.desktop', source: desktopFile, mode: 0o644 },
    { path: './usr/share/applications/dsh-client.desktop', source: desktopFile, mode: 0o644 },
    { path: './opt/dsh-client/resources/icon.png', source: iconFile, mode: 0o644 },
    { path: './usr/share/icons/hicolor/512x512/apps/dsh-client.png', source: iconFile, mode: 0o644 },
    { path: './usr/bin/dsh-client', source: wrapper, mode: 0o755 },
    { path: './opt/dsh-client/dsh-client', source: wrapper, mode: 0o755 },
  ]
  const installedBytes = installedFiles.reduce((total, file) => total + statSync(file.source).size, 0)

  const directories = new Set(['./usr/share/applications', './usr/share/icons/hicolor/512x512/apps'])
  for (const file of installedFiles) {
    const parts = file.path.split('/').filter(part => part !== '.' && part !== '')
    for (let depth = 1; depth < parts.length; depth += 1) directories.add(`./${parts.slice(0, depth).join('/')}`)
  }

  const dataTar = join(work, 'data.tar')
  const dataWriter = new TarWriter(dataTar)
  for (const directory of [...directories].sort()) await dataWriter.addDirectory(directory)
  for (const file of installedFiles) await dataWriter.addFile(file.path, { source: file.source, mode: file.mode })
  await dataWriter.finish()

  const control = renderControlFile({
    packageName: PACKAGE_NAME,
    version,
    architecture: ARCHITECTURE,
    maintainer: MAINTAINER,
    depends: ['libgtk-3-0', 'libnss3', 'libx11-xcb1', 'libxss1', 'libasound2'],
    section: SECTION,
    priority: 'optional',
    installedSizeKiB: Math.ceil(installedBytes / 1024),
    description: {
      synopsis: 'Desktop client for a remote DeepSeek Harness server',
      paragraphs: [
        'An Electron window that renders the DeepSeek Harness web interface served by a remote',
        '`dsh --profile web` instance. The address is entered on first run and remembered in',
        '~/.config/dsh-client/remote-server.json; use File > Server… to switch servers.',
        '',
        'The client holds no Harness code or credentials: sign-in stays with the server password',
        'page, and window.open links open in the system browser.',
      ],
    },
  })

  const controlTar = join(work, 'control.tar')
  const controlWriter = new TarWriter(controlTar)
  await controlWriter.addDirectory('./')
  await controlWriter.addFile('./control', { data: Buffer.from(control, 'utf8') })
  await controlWriter.addFile('./postinst', { source: postinst, mode: 0o755 })
  await controlWriter.addFile('./postrm', { source: postrm, mode: 0o755 })
  await controlWriter.finish()

  log('deb', 'compressing control and data archives')
  const controlTarGz = `${controlTar}.gz`
  const dataTarGz = `${dataTar}.gz`
  await gzipFile(controlTar, controlTarGz)
  await gzipFile(dataTar, dataTarGz)

  const mtimeSeconds = Math.floor(Date.now() / 1000)
  const debianBinary = join(work, 'debian-binary')
  writeFileSync(debianBinary, '2.0\n')
  const artifact = join(REPO_ROOT, 'releases', version, `${PACKAGE_NAME}_${version}_${ARCHITECTURE}.deb`)
  mkdirSync(dirname(artifact), { recursive: true })
  writeFileSync(artifact, buildArArchive([
    { name: 'debian-binary', data: readFileSync(debianBinary), mtimeSeconds },
    { name: 'control.tar.gz', data: readFileSync(controlTarGz), mtimeSeconds },
    { name: 'data.tar.gz', data: readFileSync(dataTarGz), mtimeSeconds },
  ]))

  log('deb', `installed size ${formatBytes(installedBytes)}; data.tar.gz ${formatBytes(statSync(dataTarGz).size)}`)
  log('deb', `artifact: ${posix(artifact)} (${formatBytes(statSync(artifact).size)})`)
  rmSync(work, { recursive: true, force: true })
}

await main()
