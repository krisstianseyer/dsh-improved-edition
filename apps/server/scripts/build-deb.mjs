#!/usr/bin/env node
/** Build the Debian package for the headless dsh web server. */

import { spawn } from 'node:child_process'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { join, relative, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { createGzip } from 'node:zlib'
import { pipeline } from 'node:stream/promises'

import { AR_GLOBAL_HEADER, arMemberHeader, renderControlFile, TarWriter } from './lib/deb-format.mjs'
import { ensureApplication, verifyApplication } from './lib/assembly.mjs'
import { ensureNodeDistribution, nodeVersion } from './lib/download.mjs'
import {
  artifactPath, cacheDirectory, formatBytes, log, releaseVersion, releasesDirectory, REPO_ROOT, requireFile, SERVER_ROOT,
} from './lib/project.mjs'

const PACKAGING = join(SERVER_ROOT, 'packaging', 'debian')
const MAINTAINER = 'Krisstian Vega-Seyer'
const PACKAGE_NAME = 'dsh-server'
const ARCHITECTURE = 'amd64'
const DEFAULT_PORT = 3080

function packagingFile(name) {
  const path = join(PACKAGING, name)
  requireFile(path, 'the server packaging sources are incomplete')
  return path
}

function walkFiles(directory) {
  const files = []
  const visit = current => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) visit(path)
      else if (entry.isFile()) files.push(path)
    }
  }
  visit(directory)
  return files
}

function posix(path) {
  return path.split(sep).join('/')
}

function fileMode(source) {
  return (statSync(source).mode & 0o111) === 0 ? 0o644 : 0o755
}

function totalBytes(paths) {
  let bytes = 0
  for (const path of paths) bytes += statSync(path).size
  return bytes
}

function toWslPath(path) {
  const match = /^([A-Za-z]):\\(.*)$/u.exec(path)
  if (match === null) throw new Error(`wsl: ${path} is not a drive-letter path`)
  return `/mnt/${match[1].toLowerCase()}/${match[2].replaceAll('\\', '/')}`
}

function tryCommand(command, args) {
  return new Promise(resolve => {
    const child = spawn(command, args, { stdio: 'ignore' })
    child.once('error', () => resolve(false))
    child.once('close', code => resolve(code === 0))
  })
}

/**
 * Verify the artifact with dpkg-deb: natively on Linux, or through the Ubuntu WSL distribution on Windows.
 * @param debPath - Built package.
 * @returns Verification status text for the report.
 */
async function verifyPackage(debPath) {
  if (process.platform !== 'win32') {
    if (!existsSync('/usr/bin/dpkg-deb') && !existsSync('/bin/dpkg-deb')) return 'skipped: dpkg-deb is not installed'
    const code = await new Promise(resolve => {
      const child = spawn('dpkg-deb', ['-I', debPath], { stdio: 'inherit' })
      child.once('error', () => resolve(1))
      child.once('close', resolve)
    })
    if (code !== 0) throw new Error(`dpkg-deb -I rejected ${debPath}`)
    return 'dpkg-deb -I (native)'
  }
  if (!await tryCommand('wsl.exe', ['-d', 'Ubuntu', '-e', 'true'])) {
    return 'skipped: no WSL Ubuntu distribution is available'
  }
  const code = await new Promise(resolve => {
    const child = spawn('wsl.exe', ['-d', 'Ubuntu', '-e', 'dpkg-deb', '-I', toWslPath(debPath)], { stdio: 'inherit' })
    child.once('error', () => resolve(1))
    child.once('close', resolve)
  })
  if (code !== 0) throw new Error(`dpkg-deb -I rejected ${debPath} inside WSL`)
  return 'dpkg-deb -I (WSL Ubuntu)'
}

async function gzipFile(source, destination) {
  await pipeline(createReadStream(source), createGzip({ level: 9 }), createWriteStream(destination))
}

async function writeArArchive(destination, members) {
  const stream = createWriteStream(destination)
  const write = async buffer => {
    if (!stream.write(buffer)) await once(stream, 'drain')
  }
  await write(AR_GLOBAL_HEADER)
  for (const member of members) {
    const size = statSync(member.path).size
    await write(arMemberHeader({ name: member.name, size, mtimeSeconds: member.mtimeSeconds, mode: 0o100644 }))
    await pipeline(createReadStream(member.path), stream, { end: false })
    if (size % 2 === 1) await write(Buffer.from('\n', 'ascii'))
  }
  stream.end()
  await once(stream, 'close')
}

async function main() {
  const { values } = parseArgs({
    options: {
      version: { type: 'string' },
      refresh: { type: 'boolean', default: false },
      'skip-verify': { type: 'boolean', default: false },
      port: { type: 'string' },
    },
    allowPositionals: false,
  })
  const version = releaseVersion(values.version)
  const port = values.port === undefined ? DEFAULT_PORT : Number(values.port)
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error(`--port must be 1-65535, got ${String(values.port)}`)
  const cache = cacheDirectory()
  const work = join(cache, 'build', `deb-${version}`)
  const filename = `${PACKAGE_NAME}_${version}_${ARCHITECTURE}.deb`
  const artifact = artifactPath(version, filename)
  mkdirSync(join(releasesDirectory(), version), { recursive: true })

  requireFile(join(REPO_ROOT, 'apps', 'cli', 'lib', 'bin.js'), 'pnpm run build:artifacts')
  requireFile(join(REPO_ROOT, 'apps', 'web', 'dist', 'index.html'), 'pnpm run build:web')

  log('deb', `assembling dsh server ${version}`)
  const app = await ensureApplication({ repoRoot: REPO_ROOT, cacheRoot: cache, version, refresh: values.refresh, log: message => log('deb', message) })
  await verifyApplication(app)
  log('deb', `application ${formatBytes(totalBytes(walkFiles(app)))} in ${app}`)

  const node = await ensureNodeDistribution({ version: nodeVersion(REPO_ROOT), platform: 'linux-x64', cacheDirectory: cache })
  log('deb', `node runtime ${formatBytes(totalBytes(walkFiles(node)))} in ${node}`)

  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })

  const postinst = packagingFile('postinst')
  const prerm = packagingFile('prerm')
  const postrm = packagingFile('postrm')
  const conffiles = packagingFile('conffiles')
  const unit = packagingFile('dsh-web.service')
  const envFile = packagingFile('dsh.env')
  const envExample = packagingFile('dsh.env.example')
  const wrapper = packagingFile('dsh')
  const usrWrapper = packagingFile('usr-bin-dsh')

  const appFiles = walkFiles(app)
  const installedKiB = Math.ceil((
    totalBytes(appFiles)
    + totalBytes([join(node, 'bin', 'node'), join(node, 'LICENSE')])
    + totalBytes([postinst, prerm, postrm, conffiles, unit, envFile, envExample, wrapper, usrWrapper])
    + statSync(join(SERVER_ROOT, 'scripts', 'detect-listen.mjs')).size
    + statSync(join(SERVER_ROOT, 'scripts', 'lib', 'listeners.mjs')).size
  ) / 1024)

  const control = renderControlFile({
    packageName: PACKAGE_NAME,
    version,
    architecture: ARCHITECTURE,
    maintainer: MAINTAINER,
    depends: ['ca-certificates'],
    section: 'web',
    priority: 'optional',
    installedSizeKiB: installedKiB,
    description: {
      synopsis: 'DeepSeek Harness remote web server',
      paragraphs: [
        'Serves the DeepSeek Harness browser interface through the headless web profile on an',
        'isolated Node runtime, with password sign-in for remote browsers.',
        '',
        'The service binds the loopback listener the web profile creates by default plus one',
        'listener for every address detected at install time (Tailscale IPv4 addresses and the',
        'default-route source address). Edit /etc/dsh/dsh.env to add, remove, or rotate them.',
        '',
        'State, sessions, and profile settings live in /var/lib/dsh under the dsh system user.',
      ],
    },
  })

  const controlTar = join(work, 'control.tar')
  const dataTar = join(work, 'data.tar')
  const controlTarGz = `${controlTar}.gz`
  const dataTarGz = `${dataTar}.gz`

  const controlWriter = new TarWriter(controlTar)
  await controlWriter.addDirectory('./')
  await controlWriter.addFile('./control', { data: Buffer.from(control, 'utf8') })
  await controlWriter.addFile('./postinst', { source: postinst, mode: 0o755 })
  await controlWriter.addFile('./prerm', { source: prerm, mode: 0o755 })
  await controlWriter.addFile('./postrm', { source: postrm, mode: 0o755 })
  await controlWriter.addFile('./conffiles', { source: conffiles })
  await controlWriter.finish()

  const directories = new Set(['./', './opt', './opt/dsh', './opt/dsh/app', './opt/dsh/bin', './opt/dsh/libexec', './opt/dsh/node', './opt/dsh/node/bin',
    './etc', './etc/dsh', './usr', './usr/bin', './lib', './lib/systemd', './lib/systemd/system'])
  for (const file of appFiles) {
    const parts = posix(relative(app, file)).split('/').slice(0, -1)
    for (let index = 1; index <= parts.length; index += 1) directories.add(`./opt/dsh/app/${parts.slice(0, index).join('/')}`)
  }

  const dataWriter = new TarWriter(dataTar)
  for (const directory of [...directories].sort()) {
    if (directory === './') continue
    await dataWriter.addDirectory(directory)
  }
  for (const file of appFiles) {
    await dataWriter.addFile(`./opt/dsh/app/${posix(relative(app, file))}`, { source: file, mode: fileMode(file) })
  }
  await dataWriter.addFile('./opt/dsh/node/bin/node', { source: join(node, 'bin', 'node'), mode: 0o755 })
  await dataWriter.addFile('./opt/dsh/node/LICENSE', { source: join(node, 'LICENSE'), mode: 0o644 })
  await dataWriter.addFile('./opt/dsh/bin/dsh', { source: wrapper, mode: 0o755 })
  await dataWriter.addFile('./opt/dsh/libexec/detect-listen.mjs', { source: join(SERVER_ROOT, 'scripts', 'detect-listen.mjs'), mode: 0o644 })
  await dataWriter.addFile('./opt/dsh/libexec/listeners.mjs', { source: join(SERVER_ROOT, 'scripts', 'lib', 'listeners.mjs'), mode: 0o644 })
  await dataWriter.addFile('./usr/bin/dsh', { source: usrWrapper, mode: 0o755 })
  await dataWriter.addFile('./lib/systemd/system/dsh-web.service', { source: unit, mode: 0o644 })
  await dataWriter.addFile('./etc/dsh/dsh.env', { source: envFile, mode: 0o600 })
  await dataWriter.addFile('./etc/dsh/dsh.env.example', { source: envExample, mode: 0o644 })
  await dataWriter.finish()

  log('deb', 'compressing control and data archives')
  await gzipFile(controlTar, controlTarGz)
  await gzipFile(dataTar, dataTarGz)

  const mtimeSeconds = Math.floor(Date.now() / 1000)
  const debianBinary = join(work, 'debian-binary')
  writeFileSync(debianBinary, '2.0\n')

  rmSync(artifact, { force: true })
  await writeArArchive(artifact, [
    { name: 'debian-binary', path: debianBinary, mtimeSeconds },
    { name: 'control.tar.gz', path: controlTarGz, mtimeSeconds },
    { name: 'data.tar.gz', path: dataTarGz, mtimeSeconds },
  ])
  log('deb', `wrote ${artifact} (${formatBytes(statSync(artifact).size)})`)

  if (values['skip-verify']) {
    log('deb', 'verification skipped (--skip-verify)')
  } else {
    const status = await verifyPackage(artifact)
    log('deb', `verification: ${status}`)
  }
  log('deb', `artifact: ${artifact}`)
}

await main()
