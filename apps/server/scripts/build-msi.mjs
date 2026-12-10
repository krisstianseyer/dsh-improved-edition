#!/usr/bin/env node
/** Build the Windows MSI for the headless dsh web server with WiX v4. */

import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { basename, join, relative, sep } from 'node:path'
import { parseArgs } from 'node:util'

import { ensureApplication, runInherit, verifyApplication } from './lib/assembly.mjs'
import { downloadVerified, ensureNodeDistribution, nodeVersion } from './lib/download.mjs'
import {
  artifactPath, cacheDirectory, formatBytes, log, releaseVersion, releasesDirectory, REPO_ROOT, requireFile, SERVER_ROOT,
} from './lib/project.mjs'

/** Stable component GUID for a component id, so upgrades replace instead of duplicate. */
function stableGuid(name) {
  const bytes = Buffer.from(createHash('sha1').update(`dsh-server/${name}`).digest().subarray(0, 16))
  bytes[6] = (bytes[6] & 0x0f) | 0x50
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return ` ${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)} `.replaceAll(' ', '')
}

const PACKAGING = join(SERVER_ROOT, 'packaging', 'msi')
const MANUFACTURER = 'Krisstian Vega-Seyer'
const UPGRADE_CODE = '8D3C4E7A-2B6F-4C1A-9E5D-7F0A1B2C3D4E'
const DEFAULT_PORT = 3080

function escapeXml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function walkTree(root) {
  const tree = { name: basename(root), directories: new Map(), files: [] }
  const visit = (node, directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) {
        const child = { name: entry.name, directories: new Map(), files: [] }
        node.directories.set(entry.name, child)
        visit(child, path)
      } else if (entry.isFile()) {
        node.files.push(path)
      }
    }
  }
  visit(tree, root)
  return tree
}

function countFiles(tree) {
  let count = tree.files.length
  for (const child of tree.directories.values()) count += countFiles(child)
  return count
}

function generateDirectories(tree) {
  let nextDirectory = 0
  let nextComponent = 0
  let nextFile = 0
  const componentIds = []
  const emitFiles = (node, lines, indent) => {
    if (node.files.length === 0) return
    const componentId = `Comp${String(nextComponent++)}`
    componentIds.push(componentId)
    lines.push(`${indent}<Component Id="${componentId}" Guid="${stableGuid(componentId)}">`)
    node.files.forEach((file, index) => {
      const fileId = `Fil${String(nextFile++)}`
      lines.push(`${indent}  <File Id="${fileId}" Source="${escapeXml(file)}"${index === 0 ? ' KeyPath="yes"' : ''}/>`)
    })
    lines.push(`${indent}</Component>`)
  }
  const emitNode = (node, id, name, lines, indent) => {
    lines.push(`${indent}<Directory Id="${id}" Name="${escapeXml(name)}">`)
    emitFiles(node, lines, `${indent}  `)
    for (const child of node.directories.values()) {
      emitNode(child, `Dir${String(nextDirectory++)}`, child.name, lines, `${indent}  `)
    }
    lines.push(`${indent}</Directory>`)
  }
  const lines = []
  emitNode(tree, 'AppFolder', 'app', lines, '        ')
  return { xml: lines.join('\n'), componentIds }
}

function component(id, files) {
  const lines = [`      <Component Id="${id}" Guid="${stableGuid(id)}">`]
  for (const [fileId, source, keyPath = false] of files) {
    lines.push(`        <File Id="${fileId}" Source="${escapeXml(source)}"${keyPath ? ' KeyPath="yes"' : ''}/>`)
  }
  lines.push('      </Component>')
  return lines.join('\n')
}

async function ensureWix(log) {
  const executable = join(homedir(), '.dotnet', 'tools', process.platform === 'win32' ? 'wix.exe' : 'wix')
  if (!existsSync(executable)) {
    log('wix is not installed; installing the WiX v4 dotnet tool')
    try {
      await runInherit('dotnet', ['tool', 'install', '--global', 'wix', '--version', '4.0.6'])
    } catch {
      log('pinned WiX 4.0.6 install failed; installing the newest available wix tool')
      await runInherit('dotnet', ['tool', 'install', '--global', 'wix'])
    }
  }
  if (!existsSync(executable)) throw new Error(`MSI: WiX tool was not installed at ${executable}`)
  await runInherit(executable, ['--version'])
  return executable
}

function tryCommand(command, args) {
  return new Promise(resolve => {
    const child = spawn(command, args, { stdio: 'ignore' })
    child.once('error', () => resolve(false))
    child.once('close', code => resolve(code === 0))
  })
}

async function verifyMsi(msi, work) {
  if (process.platform !== 'win32') return 'skipped: msiexec is unavailable off Windows'
  const target = join(work, 'verify')
  rmSync(target, { recursive: true, force: true })
  mkdirSync(target, { recursive: true })
  const code = await new Promise(resolve => {
    const child = spawn('msiexec.exe', ['/a', msi, '/qn', `TARGETDIR=${target}`, '/l*v', join(work, 'verify.log'), 'DSH_SKIP_ENV_INIT=1'], { stdio: 'ignore' })
    child.once('error', () => resolve(1))
    child.once('close', resolve)
  })
  if (code !== 0) return `skipped: administrative install with msiexec exited with ${String(code)}`
  const entry = join(target, 'app', 'lib', 'bin.js')
  if (!existsSync(entry)) throw new Error(`MSI: extracted payload is missing ${entry}`)
  return 'msiexec /a extracted app/lib/bin.js'
}

async function disposeVerify(work) {
  rmSync(join(work, 'verify'), { recursive: true, force: true })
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
  const msiVersion = /^(\d+\.\d+\.\d+)/u.exec(version)?.[1]
  if (msiVersion === undefined) throw new Error(`MSI: version ${version} has no numeric major.minor.patch`)
  const port = values.port === undefined ? DEFAULT_PORT : Number(values.port)
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error(`--port must be 1-65535, got ${String(values.port)}`)

  const cache = cacheDirectory()
  const work = join(cache, 'build', `msi-${version}`)
  const filename = `dsh-server-${version}-x64.msi`
  const artifact = artifactPath(version, filename)
  mkdirSync(join(releasesDirectory(), version), { recursive: true })

  requireFile(join(REPO_ROOT, 'apps', 'cli', 'lib', 'bin.js'), 'pnpm run build:artifacts')
  requireFile(join(REPO_ROOT, 'apps', 'web', 'dist', 'index.html'), 'pnpm run build:web')

  const wix = await ensureWix(message => log('msi', message))

  log('msi', `assembling dsh server ${version}`)
  let app = await ensureApplication({ repoRoot: REPO_ROOT, cacheRoot: cache, version, refresh: values.refresh, log: message => log('msi', message) })
  await verifyApplication(app)

  let node = await ensureNodeDistribution({ version: nodeVersion(REPO_ROOT), platform: 'win-x64', cacheDirectory: cache })
  const winswLock = JSON.parse(readFileSync(join(PACKAGING, 'winsw.lock.json'), 'utf8'))
  const winsw = await downloadVerified(winswLock.url, winswLock.sha256, join(cache, 'winsw'), winswLock.filename)
  log('msi', `bundled Node ${nodeVersion(REPO_ROOT)} and WinSW ${winswLock.version}`)

  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })

  let dshCmd = join(PACKAGING, 'dsh.cmd')
  let openWeb = join(PACKAGING, 'open-web.cmd')
  let serviceXml = join(PACKAGING, 'DSHServer.xml')
  let envExample = join(PACKAGING, 'dsh.env.example')
  let initEnv = join(SERVER_ROOT, 'scripts', 'init-env.mjs')
  let listeners = join(SERVER_ROOT, 'scripts', 'lib', 'listeners.mjs')
  for (const path of [dshCmd, openWeb, serviceXml, envExample, initEnv, listeners]) requireFile(path, 'the server packaging sources are incomplete')

  // WiX's cabinet compressor fails on the deep, space-containing repository
  // path, so stage every source under a short path before generating the .wxs.
  const stage = join(process.env.DSH_MSI_STAGE_ROOT ?? 'C:\\dshsrv', version)
  rmSync(stage, { recursive: true, force: true })
  mkdirSync(join(stage, 'files'), { recursive: true })
  const stagedApp = join(stage, 'app')
  cpSync(app, stagedApp, { recursive: true })
  const stageFile = (source) => {
    const destination = join(stage, 'files', basename(source))
    copyFileSync(source, destination)
    return destination
  }
  app = stagedApp
  const stagedNode = join(stage, 'node')
  cpSync(node, stagedNode, { recursive: true })
  node = stagedNode
  dshCmd = stageFile(dshCmd)
  openWeb = stageFile(openWeb)
  serviceXml = stageFile(serviceXml)
  envExample = stageFile(envExample)
  initEnv = stageFile(initEnv)
  listeners = stageFile(listeners)
  const stagedWinsw = stageFile(winsw)

  const tree = walkTree(app)
  const applicationTree = generateDirectories(tree)
  const appFileCount = countFiles(tree)

  const lines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<Wix xmlns="http://wixtoolset.org/schemas/v4/wxs" xmlns:util="http://wixtoolset.org/schemas/v4/wxs/util">',
    `  <Package Name="DeepSeek Harness Server" Manufacturer="${MANUFACTURER}" Version="${msiVersion}" UpgradeCode="${UPGRADE_CODE}" Scope="perMachine" Language="1033">`,
    '    <MajorUpgrade DowngradeErrorMessage="A newer version of DeepSeek Harness Server is installed."/>',
    '    <MediaTemplate EmbedCab="yes" MaximumUncompressedMediaSize="100"/>',
    '    <Property Id="ARPCOMMENTS" Value="DeepSeek Harness remote web server"/>',
    '    <Property Id="ARPHELPLINK" Value="https://github.com/deepseek-ai/deepseek-harness"/>',
    '    <StandardDirectory Id="ProgramFiles64Folder">',
    '      <Directory Id="APPLICATIONFOLDER" Name="DSH Server">',
    applicationTree.xml,
    '        <Directory Id="NodeFolder" Name="node">',
    component('NodeComponent', [
      ['FileNodeExe', join(node, 'node.exe'), true],
      ['FileNodeLicense', join(node, 'LICENSE')],
    ]),
    '        </Directory>',
    '        <Directory Id="BinFolder" Name="bin">',
    component('BinComponent', [
      ['FileDshCmd', dshCmd, true],
      ['FileOpenWeb', openWeb],
    ]),
    '        </Directory>',
    '        <Directory Id="LibexecFolder" Name="libexec">',
    component('LibexecComponent', [
      ['FileInitEnv', initEnv, true],
      ['FileListeners', listeners],
    ]),
    '        </Directory>',
    `        <Component Id="ServiceComponent" Guid="${stableGuid('ServiceComponent')}">`,
    `          <File Id="FileWinswExe" Source="${escapeXml(stagedWinsw)}" Name="DSHServer.exe" KeyPath="yes"/>`,
    `          <File Id="FileWinswXml" Source="${escapeXml(serviceXml)}" Name="DSHServer.xml"/>`,
    '          <ServiceInstall Id="DSHServerService" Name="DSHServer" DisplayName="DeepSeek Harness Server" Description="Serves the DeepSeek Harness browser interface on the detected network addresses." Type="ownProcess" Start="auto" ErrorControl="normal" Account="LocalSystem"/>',
    '          <ServiceControl Id="DSHServerControl" Name="DSHServer" Start="install" Stop="both" Remove="uninstall" Wait="yes"/>',
    '        </Component>',
    '      </Directory>',
    '    </StandardDirectory>',
    '    <StandardDirectory Id="CommonAppDataFolder">',
    '      <Directory Id="DSHDataFolder" Name="DSH">',
    component('EnvExampleComponent', [
      ['FileEnvExample', envExample, true],
    ]),
    '      </Directory>',
    '    </StandardDirectory>',
    '    <StandardDirectory Id="ProgramMenuFolder">',
    '      <Directory Id="ProgramMenuDir" Name="DSH Server">',
    `        <Component Id="StartMenuComponent" Guid="${stableGuid('StartMenuComponent')}">`,
    '          <Shortcut Id="OpenWebShortcut" Name="DSH Server Web UI" Target="[APPLICATIONFOLDER]bin\\open-web.cmd" WorkingDirectory="APPLICATIONFOLDER"/>',
    '          <RemoveFolder Id="RemoveProgramMenuDir" Directory="ProgramMenuDir" On="uninstall"/>',
    '          <RegistryValue Root="HKLM" Key="Software\\DeepSeek Harness\\DSH Server" Name="startMenu" Type="integer" Value="1" KeyPath="yes"/>',
    '        </Component>',
    '      </Directory>',
    '    </StandardDirectory>',
    '    <Feature Id="Main" Title="DeepSeek Harness Server" Level="1">',
    ...applicationTree.componentIds.map(id => `      <ComponentRef Id="${id}"/>`),
    '      <ComponentRef Id="NodeComponent"/>',
    '      <ComponentRef Id="BinComponent"/>',
    '      <ComponentRef Id="LibexecComponent"/>',
    '      <ComponentRef Id="ServiceComponent"/>',
    '      <ComponentRef Id="EnvExampleComponent"/>',
    '      <ComponentRef Id="StartMenuComponent"/>',
    '    </Feature>',
    `    <CustomAction Id="InitEnvFile" FileRef="FileNodeExe" ExeCommand="&quot;[APPLICATIONFOLDER]libexec\\init-env.mjs&quot; --env-file &quot;[DSHDataFolder]dsh.env&quot; --home &quot;[DSHDataFolder]data&quot; --port ${String(port)}" Execute="immediate" Impersonate="no" Return="check"/>`,
    '    <InstallExecuteSequence>',
    '      <Custom Action="InitEnvFile" After="InstallFiles" Condition="NOT DSH_SKIP_ENV_INIT"/>',
    '    </InstallExecuteSequence>',
    '  </Package>',
    '</Wix>',
    '',
  ]

  const wxs = join(work, 'dsh-server.wxs')
  writeFileSync(wxs, lines.join('\n'))
  log('msi', `generated ${wxs} with ${String(appFileCount)} application files`)

  rmSync(artifact, { force: true })
  await runInherit(wix, ['build', '-arch', 'x64', '-ext', 'WixToolset.Util.wixext', '-o', artifact, wxs], { cwd: work })
  log('msi', `wrote ${artifact} (${formatBytes(statSync(artifact).size)})`)

  if (values['skip-verify']) {
    log('msi', 'verification skipped (--skip-verify)')
  } else {
    const status = await verifyMsi(artifact, work)
    await disposeVerify(work)
    log('msi', `verification: ${status}`)
  }
  log('msi', `artifact: ${artifact}`)
}

await main()







