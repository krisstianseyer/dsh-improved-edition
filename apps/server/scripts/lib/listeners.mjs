/** Pure parsing and rendering for the listener addresses the server installers detect. */

/** Port the dsh web profile serves on when no other port is configured. */
export const DEFAULT_WEB_PORT = 3080

/** Most listeners one install writes; every extra address is another bound socket. */
export const DEFAULT_LISTENER_LIMIT = 4

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/u

/**
 * Report whether a string is a dotted-quad IPv4 address.
 * @param value - Candidate address.
 * @returns True for four decimal octets in range.
 */
export function isIpv4(value) {
  return typeof value === 'string' && IPV4.test(value)
}

/**
 * Report whether an IPv4 address only reaches this host.
 * @param value - Dotted-quad address.
 * @returns True for 127/8, the unspecified address, and link-local 169.254/16.
 */
export function isUnusableIpv4(value) {
  return value.startsWith('127.') || value === '0.0.0.0' || value.startsWith('169.254.')
}

/**
 * Read the IPv4 addresses printed by `tailscale ip -4`, one per line.
 * @param text - Command output; an absent command yields the empty string.
 * @returns Unique usable addresses in output order.
 */
export function parseTailscaleIpv4(text) {
  const addresses = []
  for (const line of text.split(/\r?\n/u)) {
    const candidate = line.trim().split(/\s+/u)[0] ?? ''
    if (isIpv4(candidate) && !isUnusableIpv4(candidate) && !addresses.includes(candidate)) addresses.push(candidate)
  }
  return addresses
}

/**
 * Read the source address from `ip -4 route get 1.1.1.1`.
 * @param text - Command output; an absent command yields the empty string.
 * @returns The routed source address, or undefined when the route names none.
 */
export function parseIpRouteGet(text) {
  const match = /\bsrc\s+(\S+)/u.exec(text)
  const candidate = match?.[1]
  return candidate !== undefined && isIpv4(candidate) && !isUnusableIpv4(candidate) ? candidate : undefined
}

/**
 * Collect the usable IPv4 addresses of the host interfaces, as `os.networkInterfaces()` reports them.
 * @param interfaces - Address records keyed by interface name.
 * @returns Unique non-internal addresses in interface order.
 */
export function parseInterfaceAddresses(interfaces) {
  const addresses = []
  for (const records of Object.values(interfaces)) {
    for (const record of records ?? []) {
      if (record.internal) continue
      const family = String(record.family)
      if (family !== 'IPv4' && family !== '4') continue
      if (!isIpv4(record.address) || isUnusableIpv4(record.address)) continue
      if (!addresses.includes(record.address)) addresses.push(record.address)
    }
  }
  return addresses
}

/**
 * Order the listeners an install should bind: Tailscale first, then the routed source, then interfaces.
 * @param sources - Parsed addresses per detector, already validated.
 * @param sources.tailscale - `tailscale ip -4` addresses.
 * @param sources.ipRoute - Source address of the default route.
 * @param sources.interfaces - Host interface addresses, used by the Windows service.
 * @param sources.limit - Maximum listeners written.
 * @returns Ordered unique addresses, or an empty list when nothing usable was found.
 */
export function selectListenAddresses({ tailscale = [], ipRoute = undefined, interfaces = [], limit = DEFAULT_LISTENER_LIMIT } = {}) {
  const ordered = []
  for (const candidate of [...tailscale, ipRoute, ...interfaces]) {
    if (candidate === undefined || !isIpv4(candidate) || isUnusableIpv4(candidate)) continue
    if (!ordered.includes(candidate)) ordered.push(candidate)
  }
  return ordered.slice(0, limit)
}

/**
 * Render the `--listen` arguments one service command line carries.
 * @param addresses - Ordered listener addresses.
 * @param port - Port every listener binds.
 * @returns Space-separated `--listen host:port` pairs, or the empty string when no address was detected.
 */
export function renderListenArguments(addresses, port = DEFAULT_WEB_PORT) {
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error(`listener port must be 1-65535, got ${String(port)}`)
  return addresses.map(address => `--listen ${address}:${port}`).join(' ')
}

/**
 * Encode random bytes as the install password string.
 * @param bytes - Random bytes; 18 bytes encode to 24 base64 characters without padding.
 * @returns Base64 password text.
 */
export function formatPassword(bytes) {
  return Buffer.from(bytes).toString('base64')
}

/**
 * Render an installer environment file read by the init service and the Windows launcher.
 * @param values - File values.
 * @param values.home - DSH home directory.
 * @param values.password - Password login credential.
 * @param values.listen - Rendered `--listen` arguments; empty binds the loopback listener only.
 * @param values.extraArgs - Additional dsh arguments such as `--trusted-host`.
 * @param values.comment - Leading comment naming the file owner.
 * @returns `KEY=value` lines ending with a newline.
 */
export function renderEnvFile({ home, password, listen, extraArgs = '', comment = 'dsh server environment' }) {
  return [
    `# ${comment}`,
    '# Keep this file readable by root (or SYSTEM) only: it carries the login password.',
    `DSH_HOME=${home}`,
    `DSH_SERVER_PASSWORD=${password}`,
    `DSH_LISTEN=${listen}`,
    extraArgs === '' ? '# DSH_EXTRA_ARGS=--trusted-host example.ts.net --public-url https://example.ts.net/' : `DSH_EXTRA_ARGS=${extraArgs}`,
    '',
  ].join('\n')
}
