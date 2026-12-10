/* oxlint-disable typescript/no-unsafe-assignment, typescript/no-unsafe-call,
   typescript/no-unsafe-member-access, typescript/no-unsafe-return
   -- the packaging pipeline is plain .mjs, so these specs read untyped returns. */
import {
  DEFAULT_WEB_PORT, formatPassword, isIpv4, parseInterfaceAddresses, parseIpRouteGet, parseTailscaleIpv4,
  renderEnvFile, renderListenArguments, selectListenAddresses,
} from '../scripts/lib/listeners.mjs'

const TAILSCALE_OUTPUT = [
  '100.101.102.103',
  'fd7a:115c:a1e0::5',
  '',
].join('\n')

const IP_ROUTE_OUTPUT = '1.1.1.1 via 192.168.1.1 dev eth0 src 192.168.1.42 uid 0\n    cache\n'

describe('address parsing', () => {
  it('reads the IPv4 Tailscale address and ignores its IPv6 companion', () => {
    expect(parseTailscaleIpv4(TAILSCALE_OUTPUT)).toEqual(['100.101.102.103'])
    expect(parseTailscaleIpv4('100.64.0.5\n100.64.0.5\n')).toEqual(['100.64.0.5'])
    expect(parseTailscaleIpv4('')).toEqual([])
  })

  it('reads the routed source address from ip route output', () => {
    expect(parseIpRouteGet(IP_ROUTE_OUTPUT)).toBe('192.168.1.42')
    expect(parseIpRouteGet('1.1.1.1 via 127.0.0.1 dev lo src 127.0.0.1 uid 0')).toBeUndefined()
    expect(parseIpRouteGet('')).toBeUndefined()
  })

  it('rejects loopback, unspecified, link-local, and malformed addresses', () => {
    expect(isIpv4('192.168.1.42')).toBe(true)
    expect(isIpv4('192.168.1.256')).toBe(false)
    expect(isIpv4('not-an-address')).toBe(false)
    expect(selectListenAddresses({ tailscale: ['127.0.0.1', '0.0.0.0', '169.254.1.2', '10.0.0.4'] })).toEqual(['10.0.0.4'])
  })

  it('collects non-internal interface addresses for the Windows installer', () => {
    const addresses = parseInterfaceAddresses({
      Ethernet: [
        { address: '192.168.1.42', family: 'IPv4', internal: false },
        { address: 'fe80::1', family: 'IPv6', internal: false },
        { address: '127.0.0.1', family: 'IPv4', internal: true },
      ],
      Tailscale: [{ address: '100.101.102.103', family: 4, internal: false }],
    })
    expect(addresses).toEqual(['192.168.1.42', '100.101.102.103'])
  })
})

describe('listener selection', () => {
  it('prefers Tailscale, then the default route, then interfaces, without duplicates', () => {
    expect(selectListenAddresses({
      tailscale: ['100.101.102.103'],
      ipRoute: '100.101.102.103',
      interfaces: ['192.168.1.42', '10.0.0.7'],
    })).toEqual(['100.101.102.103', '192.168.1.42', '10.0.0.7'])
  })

  it('caps the listeners one install writes', () => {
    expect(selectListenAddresses({ tailscale: ['10.0.0.1', '10.0.0.2', '10.0.0.3'], ipRoute: '10.0.0.4', interfaces: ['10.0.0.5'], limit: 2 }))
      .toEqual(['10.0.0.1', '10.0.0.2'])
  })

  it('renders repeated --listen pairs and an empty string when nothing was detected', () => {
    expect(renderListenArguments(['100.101.102.103', '192.168.1.42'], DEFAULT_WEB_PORT))
      .toBe('--listen 100.101.102.103:3080 --listen 192.168.1.42:3080')
    expect(renderListenArguments([], 3080)).toBe('')
    expect(() => renderListenArguments(['10.0.0.1'], 0)).toThrow(/1-65535/u)
  })
})

describe('installer environment rendering', () => {
  it('encodes 18 random bytes as a 24-character password without padding', () => {
    const password = formatPassword(Buffer.alloc(18, 0xff))
    expect(password).toHaveLength(24)
    expect(password).not.toContain('=')
  })

  it('writes DSH_HOME, the password, the listeners, and an optional extra-argument line', () => {
    expect(renderEnvFile({
      home: '/var/lib/dsh',
      password: 'abcdefghijklmnopqrstuvwx',
      listen: '--listen 100.101.102.103:3080',
    })).toBe([
      '# dsh server environment',
      '# Keep this file readable by root (or SYSTEM) only: it carries the login password.',
      'DSH_HOME=/var/lib/dsh',
      'DSH_SERVER_PASSWORD=abcdefghijklmnopqrstuvwx',
      'DSH_LISTEN=--listen 100.101.102.103:3080',
      '# DSH_EXTRA_ARGS=--trusted-host example.ts.net --public-url https://example.ts.net/',
      '',
    ].join('\n'))
    expect(renderEnvFile({ home: '/srv', password: 'p', listen: '', extraArgs: '--trusted-host x' }))
      .toContain('DSH_EXTRA_ARGS=--trusted-host x')
  })
})




