#!/usr/bin/env node
/**
 * Print the `--listen` arguments a server install should use.
 * Debian postinst runs this after installing the bundled Node runtime; the Windows
 * installer runs it through the bundled node.exe. Only the argument string goes to
 * stdout, so `$(...)` captures it directly; diagnostics go to stderr.
 */

import { execFileSync } from 'node:child_process'
import { networkInterfaces } from 'node:os'
import { parseArgs } from 'node:util'

import {
  DEFAULT_WEB_PORT, parseInterfaceAddresses, parseIpRouteGet, parseTailscaleIpv4, renderListenArguments, selectListenAddresses,
} from './listeners.mjs'

function commandOutput(command, args) {
  try {
    return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 })
  } catch (error) {
    // A missing or unresponsive tool is expected on hosts that do not run it.
    if (error instanceof Error) return ''
    throw error
  }
}

const { values } = parseArgs({
  options: { port: { type: 'string' } },
  allowPositionals: false,
})
const port = values.port === undefined ? DEFAULT_WEB_PORT : Number(values.port)
if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
  console.error(`detect-listen: --port must be 1-65535, got ${String(values.port)}`)
  process.exit(2)
}

let tailscale = []
let ipRoute
let interfaces = []
if (process.platform === 'win32') {
  interfaces = parseInterfaceAddresses(networkInterfaces())
} else {
  tailscale = parseTailscaleIpv4(commandOutput('tailscale', ['ip', '-4']))
  ipRoute = parseIpRouteGet(commandOutput('ip', ['-4', 'route', 'get', '1.1.1.1']))
  if (tailscale.length === 0 && ipRoute === undefined) {
    // Without Tailscale and without `ip`, the interface list is the only remaining evidence.
    interfaces = parseInterfaceAddresses(networkInterfaces())
  }
}

const addresses = selectListenAddresses({ tailscale, ipRoute, interfaces })
if (addresses.length === 0) {
  console.error('detect-listen: no non-loopback IPv4 address was detected; only the loopback listener is available')
}
for (const address of addresses) console.error(`detect-listen: listening on ${address}:${String(port)}`)
process.stdout.write(renderListenArguments(addresses, port))
