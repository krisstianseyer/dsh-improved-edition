/** Server-password authentication, its sign-in routes, and the unauthenticated entry redirect. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-credentials'
import type { ConnectionTrustRequest } from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { LoginLimiter } from './login-limiter.ts'
import { loginLanguage, renderLoginPage } from './login-page.ts'
import {
  PasswordAuth,
  headerValue,
  hashPassword,
  requestHost,
  verifyPassword,
  type PasswordDigest,
} from './password-auth.ts'
import type { PasswordRequest } from './types.ts'

/** Stable plugin name. */
export const name = 'host-authentication-password'
/** Services owning Peer creation, credential verification, and the persistent signing key. */
export const inject = ['connection', 'connection.authentication', 'credentials']

/** Sign-in form path; the form posts back to this path. */
const LOGIN_PATH = '/login'
/** Path that removes the browser credential. */
const LOGOUT_PATH = '/logout'
/** Largest accepted sign-in form body. */
const LOGIN_BODY_LIMIT = 4 * 1024
const HTML_TYPE = 'text/html; charset=utf-8'
const HTML_HEADERS: Readonly<Record<string, string>> = {
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
  'content-type': HTML_TYPE,
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
}

/** Server-password authentication configuration. */
export interface Config {
  /** Environment variable holding the plaintext password; absent or empty disables this provider. */
  passwordVariable: string
  /** Absolute browser Cookie lifetime in days; default 30. */
  cookieMaxAgeDays: number
  /** Application name shown by the sign-in document; default `DeepSeek Harness`. */
  realmLabel: string
}

/** Validate the provider configuration before reading the password. */
export const Config: z<Config> = z.object({
  passwordVariable: z.string().min(1).default('DSH_SERVER_PASSWORD'),
  cookieMaxAgeDays: z.natural().min(1).default(30),
  realmLabel: z.string().default('DeepSeek Harness'),
})

/** Route facts shared by the sign-in handlers. */
interface LoginRuntime {
  readonly auth: PasswordAuth
  readonly digest: PasswordDigest
  readonly limiter: LoginLimiter
  readonly realmLabel: string
  /** Whether the listener accepting this request serves TLS. */
  readonly secure: (request: PasswordRequest) => boolean
}

/**
 * Read the sign-in form body without buffering more than the accepted size.
 * @param request - request owning the readable body.
 * @returns the decoded body, or undefined when it exceeds {@link LOGIN_BODY_LIMIT}.
 */
function readFormBody(request: IncomingMessage): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let settled = false
    const settle = (value: string | undefined): void => {
      if (settled) return
      settled = true
      request.off('data', onData)
      request.off('end', onEnd)
      request.off('error', onError)
      resolve(value)
    }
    const onData = (chunk: Buffer): void => {
      size += chunk.byteLength
      if (size > LOGIN_BODY_LIMIT) {
        request.pause()
        settle(undefined)
        return
      }
      chunks.push(chunk)
    }
    const onEnd = (): void => { settle(Buffer.concat(chunks).toString('utf8')) }
    const onError = (error: Error): void => {
      request.off('data', onData)
      request.off('end', onEnd)
      request.off('error', onError)
      reject(error)
    }
    request.on('data', onData)
    request.on('end', onEnd)
    request.on('error', onError)
  })
}

/** Wait before answering a refused sign-in, pacing repeated guesses. */
function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(() => { resolve() }, milliseconds) })
}

/** Address of the accepted connection; a carrier without one shares a single counter. */
function remoteAddress(request: PasswordRequest): string {
  return request.socket?.remoteAddress ?? 'unknown'
}

function writePage(response: ServerResponse, status: number, html: string, head: boolean): void {
  response.writeHead(status, HTML_HEADERS)
  response.end(head ? undefined : html)
}

function writeMethodNotAllowed(response: ServerResponse, allow: string): void {
  response.writeHead(405, {
    'allow': allow,
    'cache-control': 'no-store',
    'content-type': 'text/plain; charset=utf-8',
  })
  response.end('method not allowed\n')
}

/**
 * Answer the sign-in form: render it, compare a submission against the stored digest,
 * or refuse with the failure counter's status.
 */
async function handleLogin(
  request: IncomingMessage,
  response: ServerResponse,
  runtime: LoginRuntime,
): Promise<void> {
  const facts: PasswordRequest = request
  const language = loginLanguage(headerValue(facts.headers, 'accept-language'))
  const method = request.method
  if (method === 'GET' || method === 'HEAD') {
    writePage(response, 200, renderLoginPage({ realmLabel: runtime.realmLabel, language }), method === 'HEAD')
    return
  }
  if (method !== 'POST') {
    writeMethodNotAllowed(response, 'GET, HEAD, POST')
    return
  }
  if (runtime.limiter.exceeded(remoteAddress(facts), Date.now())) {
    writePage(response, 429, renderLoginPage({
      realmLabel: runtime.realmLabel,
      language,
      failure: 'rate-limited',
    }), false)
    return
  }
  const body = await readFormBody(request)
  if (body === undefined) {
    writePage(response, 413, renderLoginPage({
      realmLabel: runtime.realmLabel,
      language,
      failure: 'unreadable',
    }), false)
    return
  }
  const submitted = new URLSearchParams(body).get('password') ?? ''
  if (!await verifyPassword(submitted, runtime.digest)) {
    const setback = runtime.limiter.recordFailure(remoteAddress(facts), Date.now())
    await delay(setback)
    writePage(response, 401, renderLoginPage({
      realmLabel: runtime.realmLabel,
      language,
      failure: 'invalid',
    }), false)
    return
  }
  const host = requestHost(facts.headers)
  if (host === undefined) {
    response.writeHead(400, { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' })
    response.end('missing Host header\n')
    return
  }
  runtime.limiter.clearAddress(remoteAddress(facts))
  response.writeHead(303, {
    'cache-control': 'no-store',
    'location': './',
    'referrer-policy': 'no-referrer',
    'set-cookie': runtime.auth.issueCookie(host, runtime.secure(facts)),
  })
  response.end()
}

/** Answer `GET /logout` by removing the browser credential. */
function handleLogout(
  request: IncomingMessage,
  response: ServerResponse,
  runtime: LoginRuntime,
): void {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    writeMethodNotAllowed(response, 'GET, HEAD')
    return
  }
  const facts: PasswordRequest = request
  response.writeHead(303, {
    'cache-control': 'no-store',
    'location': './login',
    'referrer-policy': 'no-referrer',
    'set-cookie': runtime.auth.clearCookie(runtime.secure(facts)),
  })
  response.end()
}

/**
 * Register the password provider, its sign-in routes, and the entry redirect.
 * Activation hashes the configured password once and retains only the digest:
 * a composition without that environment variable keeps Token and QR sign-in.
 * @param ctx - plugin scope owning the shared Peer and every registration.
 * @param config - validated password source, Cookie lifetime, and realm label.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const password = process.env[config.passwordVariable] ?? ''
  if (password === '') {
    ctx.logger.info(
      `host-authentication-password: ${config.passwordVariable} is unset or empty; password sign-in stays disabled`,
    )
    return
  }
  const digest = await hashPassword(password)
  ctx.effect(() => () => {
    digest.salt.fill(0)
    digest.hash.fill(0)
  }, 'host-authentication-password: password digest')
  const auth = await PasswordAuth.create(ctx.credentials, config.cookieMaxAgeDays)
  const limiter = new LoginLimiter()
  ctx.effect(() => () => { limiter.clear() }, 'host-authentication-password: sign-in attempts')
  const peer = ctx.connection.createPeer({ principal: { kind: 'owner' } })
  ctx.connection.authentication.register({
    authenticate(request: ConnectionTrustRequest) {
      return auth.isAuthenticated(request) ? peer : undefined
    },
  })
  ctx.inject(['webServer'], (webCtx) => {
    const secure = (request: PasswordRequest): boolean =>
      request.socket?.encrypted === true
      || (request.socket?.encrypted === undefined && webCtx.webServer.protocol === 'https:')
    const runtime: LoginRuntime = {
      auth,
      digest,
      limiter,
      realmLabel: config.realmLabel,
      secure,
    }
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: LOGIN_PATH,
      auth: 'anonymous',
      handler: (request, response) => handleLogin(request, response, runtime),
    }), 'host-authentication-password: sign-in form')
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: LOGOUT_PATH,
      auth: 'anonymous',
      handler: (request, response) =>{  handleLogout(request, response, runtime) },
    }), 'host-authentication-password: sign-out')
    webCtx.on('webserver/request', async (request, response, next) => {
      const facts: PasswordRequest = request
      if (facts.socket?.destroyed === true || response.destroyed || facts.signal?.aborted === true) return
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        await next()
        return
      }
      if (request.url === undefined) {
        await next()
        return
      }
      const url = new URL(request.url, 'http://dsh.invalid')
      if (url.pathname !== '/' && url.pathname !== '/index.html') {
        await next()
        return
      }
      if (url.searchParams.has('token') || url.searchParams.has('login')) {
        await next()
        return
      }
      if (auth.isAuthenticated(request)) {
        await next()
        return
      }
      // Another provider may already admit this browser over its own Cookie, and an
      // untrusted source or failed verification keeps its own answer: only a plain
      // 401 means the entry page would refuse, which is when the form replaces it.
      const admission = webCtx.connection.admit(request)
      if (!('rejection' in admission) || admission.rejection !== 401) {
        await next()
        return
      }
      response.writeHead(303, {
        'cache-control': 'no-store',
        'location': './login',
        'referrer-policy': 'no-referrer',
      })
      response.end()
    })
  })
}
