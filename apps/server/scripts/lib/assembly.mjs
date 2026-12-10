/**
 * Assemble the runnable `dsh` application tree shared by the Debian and MSI payloads.
 * The tree is a production `pnpm deploy` of `@deepseek-ai/dsh`, completed with the
 * workspace packages that only appear as peer imports, then pruned of type and map files.
 */

import { spawn } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const JS = /\.(?:js|mjs|cjs)$/u
const PRUNED_SUFFIX = /(?:\.map|\.d\.ts|\.d\.mts|\.d\.cts|\.tsbuildinfo)$/u

function quoteForCmd(part) {
  return /[\s"&|<>^]/u.test(part) ? `"${part.replaceAll('"', '""')}"` : part
}

/**
 * Run a command with inherited stdio; no output is captured, so it works inside the DSH sandbox.
 * @param command - Executable path or name.
 * @param args - Argument vector.
 * @param options - Spawn options.
 * @param options.cwd - Working directory.
 * @param options.env - Environment.
 * @returns Resolves on exit code 0.
 */
export function runInherit(command, args, { cwd, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const invocation = process.platform === 'win32'
      ? { file: env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${[command, ...args].map(quoteForCmd).join(' ')}"`] }
      : { file: command, args }
    const child = spawn(invocation.file, invocation.args, {
      cwd, env, stdio: 'inherit',
      // The command line is already quoted for cmd.exe; Node must not quote it again.
      ...process.platform === 'win32' ? { windowsVerbatimArguments: true } : {},
    })
    child.once('error', reject)
    child.once('close', code => {
      if (code === 0) resolve()
      else reject(new Error(`server packaging: ${command} exited with ${String(code)}`))
    })
  })
}

function pnpmCommand(repoRoot, env) {
  if (env.DSH_SERVER_PNPM !== undefined) return env.DSH_SERVER_PNPM
  const local = join(repoRoot, '.tools', process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm')
  return existsSync(local) ? local : 'pnpm'
}

function* walkFiles(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) yield* walkFiles(path)
    else if (entry.isFile()) yield path
  }
}

function workspaceManifests(repoRoot) {
  const manifests = new Map()
  const add = directory => {
    const manifest = join(directory, 'package.json')
    if (!existsSync(manifest)) return
    try {
      const { name } = JSON.parse(readFileSync(manifest, 'utf8'))
      if (typeof name === 'string' && !manifests.has(name)) manifests.set(name, directory)
    } catch (error) {
      if (error instanceof SyntaxError) return
      throw error
    }
  }
  const groups = ['packages', 'vendor', 'apps']
  for (const group of groups) {
    const base = join(repoRoot, group)
    if (!existsSync(base)) continue
    for (const first of readdirSync(base, { withFileTypes: true })) {
      if (!first.isDirectory()) continue
      add(join(base, first.name))
      for (const second of readdirSync(join(base, first.name), { withFileTypes: true })) {
        if (second.isDirectory()) add(join(base, first.name, second.name))
      }
    }
  }
  const native = join(repoRoot, 'native', 'system')
  if (existsSync(native)) {
    add(native)
    const packages = join(native, 'packages')
    if (existsSync(packages)) for (const entry of readdirSync(packages, { withFileTypes: true })) {
      if (entry.isDirectory()) add(join(packages, entry.name))
    }
  }
  return manifests
}

/**
 * Replace symlinks and junctions below `nodeModulesDirectory` with real copies, so the payload survives relocation.
 * @param nodeModulesDirectory - Deployed `node_modules`.
 * @returns Number of links materialized.
 */
export function materializeLinks(nodeModulesDirectory) {
  let count = 0
  const visit = directory => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      const stats = lstatSync(path)
      if (stats.isSymbolicLink()) {
        const target = realpathSync(path)
        rmSync(path, { recursive: true, force: true })
        cpSync(target, path, { recursive: true, dereference: true })
        count += 1
      } else if (stats.isDirectory()) {
        visit(path)
      }
    }
  }
  visit(nodeModulesDirectory)
  return count
}

function missingWorkspaceImports(appDirectory) {
  const nodeModules = join(appDirectory, 'node_modules')
  const imported = new Set()
  const visit = directory => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) visit(path)
      else if (JS.test(entry.name)) {
        const text = readFileSync(path, 'utf8')
        for (const match of text.matchAll(/(?:from\s*|require\(\s*|import\(\s*)['"]@deepseek-ai\/([a-zA-Z0-9._-]+)(?:\/[^'"]*)?['"]/gu)) imported.add(match[1])
      }
    }
  }
  visit(join(appDirectory, 'lib'))
  visit(nodeModules)
  return [...imported].filter(name => !existsSync(join(nodeModules, '@deepseek-ai', name, 'package.json')))
}

function copyWorkspacePackage(source, destination) {
  rmSync(destination, { recursive: true, force: true })
  mkdirSync(destination, { recursive: true })
  cpSync(source, destination, {
    recursive: true,
    dereference: true,
    filter: path => {
      const segments = path.split(/[\\/]/u)
      if (segments.includes('node_modules') || segments.includes('tests') || segments.includes('.cache')) return false
      if (segments.includes('types') && segments[segments.indexOf('types') - 1] === 'lib') return false
      return !PRUNED_SUFFIX.test(segments.at(-1) ?? '')
    },
  })
}

/**
 * Copy every workspace package the deployed tree imports but does not contain.
 * @param repoRoot - Repository root.
 * @param appDirectory - Deployed application root.
 * @param log - Progress logger.
 * @returns Number of copied packages.
 */
export function completeWorkspaceClosure(repoRoot, appDirectory, log) {
  const manifests = workspaceManifests(repoRoot)
  let copied = 0
  for (let round = 0; round < 8; round += 1) {
    const missing = missingWorkspaceImports(appDirectory)
    if (missing.length === 0) return copied
    const unresolved = missing.filter(name => !manifests.has(`@deepseek-ai/${name}`))
    if (unresolved.length > 0) throw new Error(`server packaging: no workspace package for ${unresolved.map(name => `@deepseek-ai/${name}`).join(', ')}`)
    for (const name of missing) {
      copyWorkspacePackage(manifests.get(`@deepseek-ai/${name}`), join(appDirectory, 'node_modules', '@deepseek-ai', name))
      copied += 1
    }
    log(`completed ${String(missing.length)} workspace package${missing.length === 1 ? '' : 's'}: ${missing.join(', ')}`)
  }
  throw new Error('server packaging: workspace closure did not settle after 8 rounds')
}

/**
 * Remove type declarations, source maps, and application metadata the server never reads.
 * @param appDirectory - Deployed application root.
 * @returns Counts of removed files and bytes.
 */
export function pruneApplication(appDirectory) {
  let files = 0
  let bytes = 0
  for (const path of walkFiles(appDirectory)) {
    const relative = path.slice(appDirectory.length + 1)
    const segments = relative.split(/[\\/]/u)
    const isAppMetadata = !segments.includes('node_modules') && /^(?:README.*\.md|README\.i18n\.yaml|\.DS_Store)$/u.test(segments.at(-1) ?? '')
    if (!PRUNED_SUFFIX.test(path) && !isAppMetadata) continue
    bytes += statSync(path).size
    files += 1
    rmSync(path, { force: true })
  }
  return { files, bytes }
}

async function deployApplication(repoRoot, appDirectory, log) {
  rmSync(appDirectory, { recursive: true, force: true })
  mkdirSync(appDirectory, { recursive: true })
  const pnpmfile = join(repoRoot, 'scripts', 'python-runtime-deploy.pnpmfile.mjs')
  const args = [
    '--filter', '@deepseek-ai/dsh', 'deploy', '--legacy', '--prod',
    '--config.allow-unused-patches=true',
    // The only ignored script belongs to a POSIX-only workspace helper; deploys for either OS need its files.
    '--config.strictDepBuilds=false',
    '--config.node-linker=hoisted',
    '--config.link-workspace-packages=true',
    '--config.hoist-workspace-packages=false',
    `--config.pnpmfile=${pnpmfile}`,
    appDirectory,
  ]
  log(`deploying @deepseek-ai/dsh into ${appDirectory}`)
  await runInherit(pnpmCommand(repoRoot, process.env), args, { cwd: repoRoot })
}

function applicationIsUsable(appDirectory) {
  return existsSync(join(appDirectory, 'lib', 'bin.js'))
    && existsSync(join(appDirectory, 'node_modules', '@deepseek-ai', 'dsh-web-frontend', 'dist', 'index.html'))
}

/**
 * Deploy, complete, and prune the application tree, reusing a previous build of the same version.
 * @param options - Assembly inputs.
 * @param options.repoRoot - Repository root.
 * @param options.cacheRoot - Packaging cache.
 * @param options.version - Release version.
 * @param options.refresh - Ignore an existing assembled tree.
 * @param options.log - Progress logger.
 * @returns Absolute path of the assembled application root.
 */
export async function ensureApplication({ repoRoot, cacheRoot, version, refresh = false, log }) {
  const destination = join(cacheRoot, 'app', version)
  const marker = join(destination, '.dsh-server-app.json')
  if (!refresh && existsSync(marker) && applicationIsUsable(destination)) {
    log(`reusing assembled application ${destination}`)
    return destination
  }
  const partial = `${destination}.partial`
  await deployApplication(repoRoot, partial, log)
  if (!applicationIsUsable(partial)) throw new Error(`server packaging: deployed tree is missing lib/bin.js or the web frontend in ${partial}`)
  const links = materializeLinks(join(partial, 'node_modules'))
  if (links > 0) log(`materialized ${String(links)} package link${links === 1 ? '' : 's'}`)
  const firstPrune = pruneApplication(partial)
  log(`pruned ${String(firstPrune.files)} files (${String(Math.round(firstPrune.bytes / 1024 / 1024))} MiB)`)
  const copied = completeWorkspaceClosure(repoRoot, partial, log)
  log(`copied ${String(copied)} missing workspace packages`)
  pruneApplication(partial)
  writeFileSync(join(partial, '.dsh-server-app.json'), `${JSON.stringify({ version, assembledAt: new Date().toISOString() }, undefined, 2)}\n`)
  rmSync(destination, { recursive: true, force: true })
  renameSync(partial, destination)
  return destination
}

/**
 * Prove the assembled entry point starts and reports its version.
 * @param appDirectory - Assembled application root.
 * @returns Resolves when the entry point exits successfully.
 */
export async function verifyApplication(appDirectory) {
  await runInherit(process.execPath, [join(appDirectory, 'lib', 'bin.js'), '--version'], { cwd: appDirectory })
}
