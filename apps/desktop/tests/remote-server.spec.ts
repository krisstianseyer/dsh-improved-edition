/** Remembered workspace choice and chooser intent parsing. */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { normalizeRemoteUrl, RemoteServerStore, resolveLaunchMode } from '../src/remote-server.ts'
import { parseConnectIntent } from '../src/remote-connect.ts'

const roots: string[] = []

async function userData(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-desktop-remote-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

describe('normalizeRemoteUrl', () => {
  it('adds a scheme, keeps an explicit port, and reduces the address to an origin', () => {
    expect(normalizeRemoteUrl('100.64.0.5:3080')).toBe('http://100.64.0.5:3080')
    expect(normalizeRemoteUrl('https://host.tailnet.ts.net/')).toBe('https://host.tailnet.ts.net')
    expect(normalizeRemoteUrl(' https://host.tailnet.ts.net/ui/ ')).toBe('https://host.tailnet.ts.net')
  })

  it('refuses empty, credential-bearing, and non-HTTP addresses', () => {
    expect(() => normalizeRemoteUrl('')).toThrow(/empty/u)
    expect(() => normalizeRemoteUrl('ftp://host')).toThrow(/http/u)
    expect(() => normalizeRemoteUrl('http://user:pass@host')).toThrow(/credentials/u)
  })
})

describe('resolveLaunchMode', () => {
  const environment: NodeJS.ProcessEnv = {}

  it('prefers --remote over the stored choice', () => {
    expect(resolveLaunchMode({
      argv: ['--remote', '10.0.0.7:3080'],
      environment,
      stored: { kind: 'local' },
    })).toEqual({ kind: 'remote', url: 'http://10.0.0.7:3080' })
  })

  it('accepts --remote=<url>, --local, DSH_REMOTE_SERVER, then the stored choice', () => {
    expect(resolveLaunchMode({ argv: ['--remote=https://srv.example/'], environment, stored: undefined }))
      .toEqual({ kind: 'remote', url: 'https://srv.example' })
    expect(resolveLaunchMode({ argv: ['--local'], environment, stored: { kind: 'remote', url: 'https://srv.example' } }))
      .toEqual({ kind: 'local' })
    expect(resolveLaunchMode({ argv: [], environment: { DSH_REMOTE_SERVER: 'srv.lan:3080' }, stored: { kind: 'local' } }))
      .toEqual({ kind: 'remote', url: 'http://srv.lan:3080' })
    expect(resolveLaunchMode({ argv: [], environment, stored: { kind: 'local' } })).toEqual({ kind: 'local' })
    expect(resolveLaunchMode({ argv: [], environment, stored: undefined })).toBeUndefined()
  })

  it('reports a missing --remote value instead of silently falling back', () => {
    expect(() => resolveLaunchMode({ argv: ['--remote'], environment, stored: { kind: 'local' } })).toThrow(/requires/u)
  })
})

describe('RemoteServerStore', () => {
  it('round-trips a remote choice and clears back to the chooser', async () => {
    const store = new RemoteServerStore(await userData())
    await store.write({ kind: 'remote', url: 'https://srv.example' })
    expect(await store.read()).toEqual({ kind: 'remote', url: 'https://srv.example' })
    await store.write({ kind: 'local' })
    expect(await store.read()).toEqual({ kind: 'local' })
    await store.clear()
    expect(await store.read()).toBeUndefined()
  })

  it('treats a malformed file as no choice rather than failing startup', async () => {
    const root = await userData()
    await writeFile(join(root, 'remote-server.json'), '{ not json')
    expect(await new RemoteServerStore(root).read()).toBeUndefined()
    await writeFile(join(root, 'remote-server.json'), JSON.stringify({ mode: 'remote', url: 'ftp://x' }))
    expect(await new RemoteServerStore(root).read()).toBeUndefined()
  })

  it('writes a private file', async () => {
    const root = await userData()
    await new RemoteServerStore(root).write({ kind: 'local' })
    const text = await readFile(join(root, 'remote-server.json'), 'utf8')
    expect(JSON.parse(text)).toEqual({ mode: 'local' })
  })
})

describe('parseConnectIntent', () => {
  it('reads each chooser action', () => {
    expect(parseConnectIntent('dsh-connect://local')).toEqual({ kind: 'local' })
    expect(parseConnectIntent('dsh-connect://cancel')).toEqual({ kind: 'cancel' })
    expect(parseConnectIntent(`dsh-connect://remote?url=${encodeURIComponent('100.64.0.5:3080')}`))
      .toEqual({ kind: 'remote', url: 'http://100.64.0.5:3080' })
  })

  it('rejects unknown actions and foreign schemes', () => {
    expect(() => parseConnectIntent('dsh-connect://elsewhere')).toThrow(/unknown/u)
    expect(() => parseConnectIntent('https://example.com')).toThrow(/scheme/u)
  })
})
