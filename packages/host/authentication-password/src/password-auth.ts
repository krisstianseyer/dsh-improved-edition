/** Server-password hashing and the signed browser Cookie this provider issues. */

import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import type { CredentialProvider, CredentialRecord } from '@deepseek-ai/dsh-credentials'
import type { ConnectionTrustRequest } from '@deepseek-ai/dsh-client-connection'

/** Cookie name of the browser credential this provider issues and verifies. */
export const PASSWORD_COOKIE = 'dsh-server-password'

/** Owner-addressed record holding this Harness home's Cookie signing key. */
const RECORD_KEY = credentialKey('host-authentication-password', 'browser-session')
const DAY_MILLISECONDS = 24 * 60 * 60 * 1000
const SECRET_BYTES = 32
const SALT_BYTES = 16
const KEY_BYTES = 64
/** scrypt work factors: 2^14 iterations, 8-byte blocks, one lane (about 16 MiB). */
const SCRYPT_COST = 16_384
const SCRYPT_BLOCK_SIZE = 8
const SCRYPT_PARALLELIZATION = 1
const RECORD_VERSION = 1
const COOKIE_VERSION = 1
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]*$/

interface StoredSecretPayload {
  readonly version: typeof RECORD_VERSION
  readonly secret: string
}

interface CookiePayload {
  readonly host: string
  readonly issued: number
  readonly expires: number
}

/** One salted scrypt digest of the configured server password. */
export interface PasswordDigest {
  /** Random 16-byte salt retained beside the derived key. */
  readonly salt: Buffer
  /** 64-byte derived key compared in constant time against a submitted password. */
  readonly hash: Buffer
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function encodeBase64Url(value: Uint8Array): string {
  return Buffer.from(value).toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/u, '')
}

function decodeBase64Url(value: string): Buffer | undefined {
  if (!BASE64URL_PATTERN.test(value) || value.length % 4 === 1) return undefined
  const padding = '='.repeat((4 - value.length % 4) % 4)
  const decoded = Buffer.from(value.replaceAll('-', '+').replaceAll('_', '/') + padding, 'base64')
  return encodeBase64Url(decoded) === value ? decoded : undefined
}

/**
 * Read one request header from either the Fetch or the node:http representation.
 * @param headers - request headers supplied by the carrier.
 * @param name - lowercase header name.
 * @returns the first value, or undefined when the header is absent or not a string.
 */
export function headerValue(
  headers: ConnectionTrustRequest['headers'],
  name: string,
): string | undefined {
  if (headers instanceof Headers) return headers.get(name) ?? undefined
  const value = headers[name]
  return typeof value === 'string' ? value : undefined
}

/**
 * Read the normalized Host a request claims, which a Cookie's signature is bound to.
 * @param headers - request headers supplied by the carrier.
 * @returns the lowercased host with its port, or undefined when no Host header parses.
 */
export function requestHost(headers: ConnectionTrustRequest['headers']): string | undefined {
  const value = headerValue(headers, 'host')
  if (value === undefined) return undefined
  try {
    return new URL(`http://${value}`).host.toLowerCase()
  } catch {
    // A Host value no URL accepts cannot identify a browser credential audience.
    return undefined
  }
}

/** Split a Cookie header into name and value pairs without implementing general Cookie decoding. */
function cookiePairs(headerValueText: string): [name: string, value: string][] {
  const pairs: [string, string][] = []
  for (const segment of headerValueText.split(';')) {
    const at = segment.indexOf('=')
    if (at !== -1) pairs.push([segment.slice(0, at).trim(), segment.slice(at + 1).trim()])
  }
  return pairs
}

/** Read the exact generated cookie; the first pair of that name wins. */
function cookieValue(headerValueText: string, name: string): string | undefined {
  return cookiePairs(headerValueText).find(([candidate]) => candidate === name)?.[1]
}

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_BYTES, {
      N: SCRYPT_COST,
      r: SCRYPT_BLOCK_SIZE,
      p: SCRYPT_PARALLELIZATION,
    }, (error, key) => {
      if (error) {
        reject(error)
        return
      }
      resolve(key)
    })
  })
}

/**
 * Hash the configured server password with a fresh random salt.
 * @param password - plaintext read from the configured environment variable.
 * @returns the salt and derived key retained for sign-in comparisons.
 */
export async function hashPassword(password: string): Promise<PasswordDigest> {
  const salt = randomBytes(SALT_BYTES)
  return { salt, hash: await derive(password, salt) }
}

/**
 * Compare a submitted password against the stored digest in constant time.
 * @param password - plaintext submitted by the sign-in form.
 * @param digest - digest created by {@link hashPassword} during activation.
 * @returns true only when the derived keys are byte-identical.
 */
export async function verifyPassword(password: string, digest: PasswordDigest): Promise<boolean> {
  const candidate = await derive(password, digest.salt)
  return candidate.byteLength === digest.hash.byteLength && timingSafeEqual(candidate, digest.hash)
}

function signatureInput(payload: CookiePayload): string {
  return `${PASSWORD_COOKIE}|${payload.host}|${String(payload.issued)}|${String(payload.expires)}`
}

function signature(secret: Buffer, payload: CookiePayload): Buffer {
  return createHmac('sha256', secret).update(signatureInput(payload)).digest()
}

function encodeCookie(payload: CookiePayload, secret: Buffer): string {
  const body = encodeBase64Url(Buffer.from(JSON.stringify({ version: COOKIE_VERSION, ...payload }), 'utf8'))
  return `v${String(COOKIE_VERSION)}.${body}.${encodeBase64Url(signature(secret, payload))}`
}

function decodeCookie(value: string, secret: Buffer): CookiePayload | undefined {
  const parts = value.split('.')
  const [version, body, encodedSignature] = parts
  if (parts.length !== 3 || version !== `v${String(COOKIE_VERSION)}`
    || body === undefined || encodedSignature === undefined) return undefined
  const bodyBytes = decodeBase64Url(body)
  const actualSignature = decodeBase64Url(encodedSignature)
  if (bodyBytes === undefined || actualSignature === undefined) return undefined
  let decoded: unknown
  try {
    decoded = JSON.parse(bodyBytes.toString('utf8'))
  } catch {
    // A body that is not JSON cannot be a Cookie this plugin issued.
    return undefined
  }
  if (!isRecord(decoded)
    || decoded.version !== COOKIE_VERSION
    || typeof decoded.host !== 'string'
    || typeof decoded.issued !== 'number' || !Number.isSafeInteger(decoded.issued)
    || typeof decoded.expires !== 'number' || !Number.isSafeInteger(decoded.expires)) return undefined
  const payload: CookiePayload = { host: decoded.host, issued: decoded.issued, expires: decoded.expires }
  const expected = signature(secret, payload)
  return actualSignature.byteLength === expected.byteLength && timingSafeEqual(actualSignature, expected)
    ? payload
    : undefined
}

function canonicalSecret(value: unknown): Buffer | undefined {
  if (typeof value !== 'string') return undefined
  const decoded = decodeBase64Url(value)
  if (decoded === undefined || decoded.byteLength !== SECRET_BYTES) return undefined
  return decoded
}

function storedSecret(record: CredentialRecord | undefined): Buffer | undefined {
  if (record === undefined) return undefined
  if (record.kind !== 'grant' || !isRecord(record.payload)
    || record.payload.version !== RECORD_VERSION) {
    throw new Error('host-authentication-password: browser-session credential record has an unsupported format')
  }
  const secret = canonicalSecret(record.payload.secret)
  if (secret === undefined) {
    throw new Error('host-authentication-password: browser-session credential record has an invalid secret')
  }
  return secret
}

/**
 * Load this Harness home's Cookie signing key, creating it when no record exists.
 * A corrupt record fails activation instead of replacing the key.
 */
async function initializeSecret(credentials: CredentialProvider): Promise<Buffer> {
  const generated: StoredSecretPayload = {
    version: RECORD_VERSION,
    secret: encodeBase64Url(randomBytes(SECRET_BYTES)),
  }
  const record = await credentials.modifyRecord(RECORD_KEY, (current) => {
    if (current !== undefined) {
      storedSecret(current)
      return Promise.resolve(undefined)
    }
    return Promise.resolve({ kind: 'grant', payload: generated })
  })
  const secret = storedSecret(record)
  if (secret === undefined) {
    throw new Error('host-authentication-password: browser-session credential record was not created')
  }
  return secret
}

/** Serialize the fixed Cookie attributes; a zero lifetime deletes the Cookie. */
function cookieHeader(value: string, maxAgeSeconds: number, secure: boolean): string {
  const attributes = `${PASSWORD_COOKIE}=${value}; Max-Age=${String(maxAgeSeconds)}; Path=/; HttpOnly; SameSite=Lax`
  return secure ? `${attributes}; Secure` : attributes
}

/**
 * Issue and verify the browser Cookie of the server-password provider.
 * Activation asks for this class after hashing the password, so only the
 * signature key and the Cookie lifetime stay reachable from the plugin.
 */
export class PasswordAuth {
  private constructor(
    private readonly secret: Buffer,
    private readonly lifetimeMilliseconds: number,
  ) {
    if (!Number.isSafeInteger(this.lifetimeMilliseconds) || this.lifetimeMilliseconds <= 0) {
      throw new Error('host-authentication-password: cookieMaxAgeDays exceeds the safe timestamp range')
    }
  }

  /**
   * Load the persisted signing key and create the Cookie issuer.
   * @param credentials - persistent credential provider of the Web profile.
   * @param maxAgeDays - positive absolute Cookie lifetime in days.
   * @returns the issuer bound to this Harness home's persisted key.
   */
  static async create(credentials: CredentialProvider, maxAgeDays: number): Promise<PasswordAuth> {
    return new PasswordAuth(await initializeSecret(credentials), maxAgeDays * DAY_MILLISECONDS)
  }

  /** Seconds this issuer writes to `Max-Age`; a browser drops the Cookie afterwards. */
  get maxAgeSeconds(): number {
    return Math.floor(this.lifetimeMilliseconds / 1000)
  }

  /**
   * Build the `Set-Cookie` value that signs one browser in.
   * @param host - Host of the submitted form, which the signature binds the Cookie to.
   * @param secure - whether the receiving listener serves TLS.
   * @returns the complete header value carrying a fresh issue and expiry time.
   */
  issueCookie(host: string, secure: boolean): string {
    const issued = Date.now()
    const value = encodeCookie({ host, issued, expires: issued + this.lifetimeMilliseconds }, this.secret)
    return cookieHeader(value, this.maxAgeSeconds, secure)
  }

  /**
   * Build the `Set-Cookie` value that removes the browser credential.
   * @param secure - whether the receiving listener serves TLS.
   * @returns the complete header value expiring this Cookie immediately.
   */
  clearCookie(secure: boolean): string {
    return cookieHeader('', 0, secure)
  }

  /**
   * Verify the Cookie carried by one Host request.
   * @param request - request headers carrying Host and Cookie.
   * @returns true only for an unexpired Cookie this activation signed for the request's Host.
   */
  isAuthenticated(request: ConnectionTrustRequest): boolean {
    const host = requestHost(request.headers)
    const raw = headerValue(request.headers, 'cookie')
    if (host === undefined || raw === undefined) return false
    const value = cookieValue(raw, PASSWORD_COOKIE)
    if (value === undefined) return false
    const payload = decodeCookie(value, this.secret)
    if (payload === undefined || payload.host !== host) return false
    const now = Date.now()
    return payload.issued <= now && payload.expires > now
      && payload.expires > payload.issued
      && payload.expires - payload.issued <= this.lifetimeMilliseconds
  }
}


