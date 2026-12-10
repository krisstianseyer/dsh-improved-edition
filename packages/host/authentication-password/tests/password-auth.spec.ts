/** Salted scrypt digests and the signed browser Cookie of the password provider. */
import { afterEach, expect, it, vi } from 'vitest'
import { PASSWORD_COOKIE, PasswordAuth, hashPassword, verifyPassword } from '../src/password-auth.ts'
import { RecordCredentials } from './record-credentials.ts'

afterEach(() => { vi.useRealTimers() })

const HOST = 'localhost:3080'
const PASSWORD = 'correct horse battery staple'

function base64Url(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url')
}

/** Extract the `name=value` pair from a complete Set-Cookie header value. */
function cookiePair(setCookie: string): string {
  const pair = setCookie.split(';', 1)[0]
  if (pair === undefined) throw new Error('set-cookie header carries no pair')
  return pair
}

/** Rewrite one character of a Cookie's third field, keeping the first two intact. */
function tamperSignature(pair: string): string {
  const separator = pair.indexOf('=')
  const parts = pair.slice(separator + 1).split('.')
  const [version, body, signature] = parts
  if (version === undefined || body === undefined || signature === undefined) {
    throw new Error('cookie carries no signature')
  }
  return `${pair.slice(0, separator + 1)}${version}.${body}.${signature.startsWith('A') ? 'B' : 'A'}${signature.slice(1)}`
}

/** Rewrite one character of a Cookie's second field, keeping its signature. */
function tamperBody(pair: string): string {
  const separator = pair.indexOf('=')
  const parts = pair.slice(separator + 1).split('.')
  const [version, body, signature] = parts
  if (version === undefined || body === undefined || signature === undefined) {
    throw new Error('cookie carries no body')
  }
  return `${pair.slice(0, separator + 1)}${version}.${body.startsWith('A') ? 'B' : 'A'}${body.slice(1)}.${signature}`
}

async function mounted(maxAgeDays = 30, credentials = new RecordCredentials()) {
  return { credentials, auth: await PasswordAuth.create(credentials, maxAgeDays) }
}

it('accepts the configured password and rejects any other submission', async () => {
  const digest = await hashPassword(PASSWORD)
  await expect(verifyPassword(PASSWORD, digest)).resolves.toBe(true)
  await expect(verifyPassword(`${PASSWORD} `, digest)).resolves.toBe(false)
  await expect(verifyPassword('', digest)).resolves.toBe(false)
})

it('accepts its own Cookie only for the Host it was issued for', async () => {
  const { auth } = await mounted()
  const pair = cookiePair(auth.issueCookie(HOST, false))
  expect(pair.startsWith(`${PASSWORD_COOKIE}=`)).toBe(true)
  expect(auth.isAuthenticated({ headers: { host: HOST, cookie: pair } })).toBe(true)
  expect(auth.isAuthenticated({ headers: { host: 'localhost:3081', cookie: pair } })).toBe(false)
  expect(auth.isAuthenticated({ headers: { host: HOST } })).toBe(false)
  expect(auth.isAuthenticated({ headers: { cookie: pair } })).toBe(false)
  expect(auth.isAuthenticated({ headers: { host: HOST, cookie: 'other=value' } })).toBe(false)
})

it('rejects a Cookie whose signature or payload was rewritten', async () => {
  const { auth } = await mounted()
  const pair = cookiePair(auth.issueCookie(HOST, false))
  expect(auth.isAuthenticated({ headers: { host: HOST, cookie: tamperSignature(pair) } })).toBe(false)
  expect(auth.isAuthenticated({ headers: { host: HOST, cookie: tamperBody(pair) } })).toBe(false)
})

it('rejects an expired Cookie and one issued after the verifying clock', async () => {
  vi.useFakeTimers({ now: new Date('2026-01-01T00:00:00Z') })
  const { auth } = await mounted()
  const pair = cookiePair(auth.issueCookie(HOST, false))
  expect(auth.isAuthenticated({ headers: { host: HOST, cookie: pair } })).toBe(true)

  vi.setSystemTime(new Date('2026-01-31T00:00:01Z'))
  expect(auth.isAuthenticated({ headers: { host: HOST, cookie: pair } })).toBe(false)

  vi.setSystemTime(new Date('2025-12-31T00:00:00Z'))
  expect(auth.isAuthenticated({ headers: { host: HOST, cookie: pair } })).toBe(false)
})

it('rejects a Cookie whose lifetime exceeds the verifier configuration', async () => {
  const credentials = new RecordCredentials()
  const shortLived = (await mounted(30, credentials)).auth
  const longLived = (await mounted(60, credentials)).auth
  const pair = cookiePair(longLived.issueCookie(HOST, false))
  expect(longLived.isAuthenticated({ headers: { host: HOST, cookie: pair } })).toBe(true)
  expect(shortLived.isAuthenticated({ headers: { host: HOST, cookie: pair } })).toBe(false)
})

it('retains the persisted signing key across activations', async () => {
  const credentials = new RecordCredentials()
  const first = (await mounted(30, credentials)).auth
  const pair = cookiePair(first.issueCookie(HOST, false))
  const second = (await mounted(30, credentials)).auth
  expect(second.isAuthenticated({ headers: { host: HOST, cookie: pair } })).toBe(true)
  expect(credentials.modifies).toBe(2)
  const unrelated = (await mounted()).auth
  expect(unrelated.isAuthenticated({ headers: { host: HOST, cookie: pair } })).toBe(false)
})

it('rejects every malformed Cookie value without reading a signature', async () => {
  const { auth } = await mounted()
  const issued = cookiePair(auth.issueCookie(HOST, false))
  const signature = issued.slice(issued.indexOf('=') + 1).split('.')[2]
  const bodies = [
    'v1.only-two-fields',
    `v2.${signature ?? ''}.${signature ?? ''}`,
    `v1.!!.${signature ?? ''}.`,
    `v1.${base64Url('not json')}.${signature ?? ''}`,
    `v1.${base64Url('"text"')}.${signature ?? ''}`,
    `v1.${base64Url(JSON.stringify({ version: 2, host: HOST, issued: 1, expires: 2 }))}.${signature ?? ''}`,
    `v1.${base64Url(JSON.stringify({ version: 1, host: HOST, issued: 1.5, expires: 2 }))}.${signature ?? ''}`,
    `v1.${base64Url(JSON.stringify({ version: 1, issued: 1, expires: 2 }))}.${signature ?? ''}`,
    `v1.${base64Url(JSON.stringify({ version: 1, host: HOST, issued: 1 }))}.${signature ?? ''}`,
  ]
  for (const value of bodies) {
    expect(auth.isAuthenticated({ headers: { host: HOST, cookie: `${PASSWORD_COOKIE}=${value}` } })).toBe(false)
  }
})

it('reports the Cookie lifetime and refuses an unusable one', async () => {
  const credentials = new RecordCredentials()
  const { auth } = await mounted(30, credentials)
  expect(auth.maxAgeSeconds).toBe(2_592_000)
  const setCookie = auth.issueCookie(HOST, true)
  expect(setCookie).toContain('Max-Age=2592000')
  expect(setCookie).toContain('Path=/')
  expect(setCookie).toContain('HttpOnly')
  expect(setCookie).toContain('SameSite=Lax')
  expect(setCookie).toContain('Secure')
  expect(auth.issueCookie(HOST, false)).not.toContain('; Secure')
  expect(auth.clearCookie(true)).toBe(
    `${PASSWORD_COOKIE}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax; Secure`,
  )
  await expect(PasswordAuth.create(credentials, 0)).rejects.toThrow('cookieMaxAgeDays exceeds the safe timestamp range')
  await expect(PasswordAuth.create(credentials, Number.MAX_SAFE_INTEGER)).rejects.toThrow('cookieMaxAgeDays exceeds the safe timestamp range')
})

it('fails activation on a corrupt signing-key record', async () => {
  const unsupported = new RecordCredentials()
  unsupported.record = { kind: 'grant', payload: { version: 2 } }
  await expect(PasswordAuth.create(unsupported, 30)).rejects.toThrow('unsupported format')

  const apiKey = new RecordCredentials()
  apiKey.record = { kind: 'api-key', key: 'unusable' }
  await expect(PasswordAuth.create(apiKey, 30)).rejects.toThrow('unsupported format')

  const invalidSecret = new RecordCredentials()
  invalidSecret.record = { kind: 'grant', payload: { version: 1, secret: 'not a base64url key' } }
  await expect(PasswordAuth.create(invalidSecret, 30)).rejects.toThrow('invalid secret')
})
