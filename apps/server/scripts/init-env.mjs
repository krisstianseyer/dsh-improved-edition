#!/usr/bin/env node
/**
 * Write the Windows server environment file during MSI installation.
 * The MSI runs this with the bundled node.exe after InstallFiles. An existing file
 * with a non-empty password is kept, so repair and upgrade never rotate the password.
 */

import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { dirname } from 'node:path'
import { parseArgs } from 'node:util'

import { DEFAULT_WEB_PORT, formatPassword, parseInterfaceAddresses, renderEnvFile, renderListenArguments, selectListenAddresses } from './listeners.mjs'

const { values } = parseArgs({
  options: {
    'env-file': { type: 'string' },
    home: { type: 'string' },
    port: { type: 'string' },
    force: { type: 'boolean', default: false },
  },
  allowPositionals: false,
})
if (values['env-file'] === undefined || values.home === undefined) {
  console.error('init-env: --env-file and --home are required')
  process.exit(2)
}
const port = values.port === undefined ? DEFAULT_WEB_PORT : Number(values.port)
if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
  console.error(`init-env: --port must be 1-65535, got ${String(values.port)}`)
  process.exit(2)
}

const envFile = values['env-file']
if (!values.force && existsSync(envFile)) {
  const existing = readFileSync(envFile, 'utf8')
  const password = /^DSH_SERVER_PASSWORD=(.+)$/mu.exec(existing)?.[1]?.trim()
  if (password !== undefined && password !== '') {
    console.log(`init-env: keeping the existing password in ${envFile}`)
    process.exit(0)
  }
}

const addresses = selectListenAddresses({ interfaces: parseInterfaceAddresses(networkInterfaces()) })
const password = formatPassword(randomBytes(18))
mkdirSync(dirname(envFile), { recursive: true })
writeFileSync(envFile, renderEnvFile({
  home: values.home,
  password,
  listen: renderListenArguments(addresses, port),
  comment: 'dsh server environment, written by the MSI installer',
}), { mode: 0o600 })

try {
  execFileSync('icacls', [envFile, '/inheritance:r',
    '/grant:r', '*S-1-5-18:(R,W)', '/grant:r', '*S-1-5-32-544:(R,W)'],
  { stdio: ['ignore', 'ignore', 'ignore'] })
} catch (error) {
  // A host without icacls keeps the inherited ProgramData permissions; the password still works.
  if (!(error instanceof Error)) throw error
}

console.log(`init-env: wrote ${envFile}`)
console.log(`init-env: password ${password}`)
for (const address of addresses) console.log(`init-env: listener http://${address}:${String(port)}/`)
