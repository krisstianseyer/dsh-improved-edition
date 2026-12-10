/** Sign-in routes, entry redirect, and provider registration on a composed Host scope. */
import { IncomingMessage } from 'node:http'
import type { ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { Context } from '@deepseek-ai/cordis'
import {
  ConnectionAuthentication,
  type AuthenticationProvider,
  type HostConnectionHandle,
  type PeerScope,
} from '@deepseek-ai/dsh-client-connection'
import type { WebRoute, WebServer } from '@deepseek-ai/dsh-host-webserver'
import { afterEach, expect, it, vi } from 'vitest'
import * as Password from '../src/index.ts'
import { PASSWORD_COOKIE } from '../src/password-auth.ts'
import { RecordCredentials } from './record-credentials.ts'

const ENV_NAME = 'DSH_TEST_SERVER_PASSWORD'
const PASSWORD = 'let me in'
const HOST = 'localhost:3080'

const roots: Context[] = []
const sockets: Socket[] = []

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy()
  for (const ctx of roots.splice(0)) await ctx.fiber.dispose()
  vi.useRealTimers()
  Reflect.deleteProperty(process.env, ENV_NAME)
})

interface MountOptions {
  /** Leave the configured variable unset, as a deployment without password sign-in does. */
  readonly disabled?: boolean
  readonly secure?: boolean
  readonly config?: Partial<Password.Config>
}

async function mounted(options: MountOptions = {}) {
  if (options.disabled !== true) process.env[ENV_NAME] = PASSWORD
  const ctx = new Context()
  roots.push(ctx)
  const providers: AuthenticationProvider[] = []
  const routes: WebRoute[] = []
  const credentials = new RecordCredentials()
  let sequence = 0
  const authentication = new ConnectionAuthentication(ctx)
  const connection: HostConnectionHandle = {
    authentication,
    browserPeer: {
      principal: { kind: 'owner' },
      interactions: 'answer',
      ctx,
      signal: new AbortController().signal,
      id: 'compat-peer',
      dispose: async () => {},
    } as PeerScope,
    allowsRemoteAuthorities: false,
    rpc: {
      handle() { throw new Error('RPC registration is outside this fixture') },
      intercept() { throw new Error('RPC interception is outside this fixture') },
    },
    fetch: { register() { throw new Error('Fetch routes are outside this fixture') } },
    createSharedFetchHandler() { throw new Error('Fetch dispatch is outside this fixture') },
    admit(facts) {
      for (const provider of providers) {
        const peer = provider.authenticate(facts)
        if (peer !== undefined) return { peer }
      }
      return { rejection: 401 }
    },
    createPeer(peerOptions) {
      const signal = new AbortController()
      return {
        id: `peer-${String(++sequence)}`,
        principal: peerOptions.principal,
        interactions: peerOptions.interactions ?? 'answer',
        ctx,
        signal: signal.signal,
        dispose: async () => { signal.abort() },
      } as PeerScope
    },
  }
  ctx.provide('credentials', credentials)
  ctx.provide('connection', connection)
  ctx.provide('webServer', {
    protocol: options.secure === true ? 'https:' : 'http:',
    register(route: WebRoute) {
      routes.push(route)
      return () => { routes.splice(routes.indexOf(route), 1) }
    },
  } as WebServer)
  const fiber = ctx.plugin({
    inject: Password.inject,
    async apply(scope: Context) {
      authentication.register = provider => scope.effect(() => {
        providers.push(provider)
        return () => { providers.splice(providers.indexOf(provider), 1) }
      })
      const config: Password.Config = {
        passwordVariable: ENV_NAME,
        cookieMaxAgeDays: 30,
        realmLabel: 'Test Realm',
        ...options.config,
      }
      await Password.apply(scope, config)
    },
  })
  await fiber.await()
  return { ctx, fiber, providers, routes, credentials, connection }
}

interface RequestOptions {
  readonly method?: string
  readonly url?: string
  /** Host header value; `null` omits the header entirely. */
  readonly host?: string | null
  readonly cookie?: string | undefined
  readonly acceptLanguage?: string | undefined
  readonly body?: string | undefined
}

function request(options: RequestOptions = {}): IncomingMessage {
  const socket = new Socket()
  sockets.push(socket)
  const message = new IncomingMessage(socket)
  message.method = options.method ?? 'GET'
  message.url = options.url ?? '/'
  const headers: Record<string, string> = {}
  if (options.host !== null) headers.host = options.host ?? HOST
  if (options.cookie !== undefined) headers.cookie = options.cookie
  if (options.acceptLanguage !== undefined) headers['accept-language'] = options.acceptLanguage
  message.headers = headers
  if (options.body !== undefined) {
    message.push(Buffer.from(options.body, 'utf8'))
    message.push(null)
  }
  return message
}

function response(destroyed = false) {
  const state: {
    status?: number
    headers?: Readonly<Record<string, string>> | undefined
    body?: string | undefined
  } = {}
  const res = {
    destroyed,
    writeHead(status: number, headers?: Readonly<Record<string, string>>) {
      state.status = status
      state.headers = headers
    },
    end(body?: string) { state.body = body },
  } as ServerResponse
  return { res, state }
}

function route(routes: readonly WebRoute[], path: string): WebRoute {
  const found = routes.find(entry => entry.path === path)
  if (found === undefined) throw new Error(`fixture has no route ${path}`)
  return found
}

it('registers the two anonymous routes and one owner Peer provider', async () => {
  const { providers, routes, credentials } = await mounted()
  expect(routes.map(entry => entry.path)).toEqual(['/login', '/logout'])
  expect(routes.every(entry => entry.auth === 'anonymous')).toBe(true)
  expect(providers).toHaveLength(1)
  expect(providers[0]!.authenticate({ headers: { host: HOST } })).toBeUndefined()
  expect(credentials.modifies).toBe(1)
})

it('renders the sign-in form in the request language and answers HEAD without a body', async () => {
  const { routes } = await mounted()
  const login = route(routes, '/login')
  const english = response()
  await login.handler(request({ url: '/login' }), english.res)
  expect(english.state.status).toBe(200)
  expect(english.state.headers?.['content-type']).toBe('text/html; charset=utf-8')
  expect(english.state.headers?.['cache-control']).toBe('no-store')
  expect(english.state.headers?.['content-security-policy']).toContain("default-src 'none'")
  expect(english.state.body).toContain('<title>Sign in · Test Realm</title>')
  expect(english.state.body).toContain('autocomplete="current-password"')
  expect(english.state.body).toContain('action="./login"')
  expect(english.state.body).toContain('method="post"')
  expect(english.state.body).not.toContain('script')

  const chinese = response()
  await login.handler(request({ url: '/login', acceptLanguage: 'zh-CN,zh;q=0.9' }), chinese.res)
  expect(chinese.state.body).toContain('<html lang="zh-Hans">')
  expect(chinese.state.body).toContain('密码')

  const head = response()
  await login.handler(request({ method: 'HEAD', url: '/login' }), head.res)
  expect(head.state.status).toBe(200)
  expect(head.state.body).toBeUndefined()

  const unsupported = response()
  await login.handler(request({ method: 'PUT', url: '/login' }), unsupported.res)
  expect(unsupported.state.status).toBe(405)
  expect(unsupported.state.headers?.['allow']).toBe('GET, HEAD, POST')
})

it('escapes the configured realm label in the sign-in document', async () => {
  const { routes } = await mounted({ config: { realmLabel: '<b>Harness</b> & "friends"' } })
  const reply = response()
  await route(routes, '/login').handler(request({ url: '/login' }), reply.res)
  expect(reply.state.body).toContain('&lt;b&gt;Harness&lt;/b&gt; &amp; &quot;friends&quot;')
  expect(reply.state.body).not.toContain('<b>Harness</b>')
})

it('signs a browser in, refuses a wrong password, and clears the Cookie on sign-out', async () => {
  const { routes, providers, ctx } = await mounted()
  const login = route(routes, '/login')

  const refused = response()
  await login.handler(request({ method: 'POST', url: '/login', body: 'password=wrong' }), refused.res)
  expect(refused.state.status).toBe(401)
  expect(refused.state.headers?.['set-cookie']).toBeUndefined()
  expect(refused.state.body).toContain('Incorrect password. Try again.')

  const accepted = response()
  await login.handler(request({ method: 'POST', url: '/login', body: 'password=let+me+in' }), accepted.res)
  expect(accepted.state.status).toBe(303)
  expect(accepted.state.headers?.['location']).toBe('./')
  const setCookie = accepted.state.headers?.['set-cookie']
  if (setCookie === undefined) throw new Error('sign-in minted no Cookie')
  expect(setCookie).toContain(`${PASSWORD_COOKIE}=`)
  expect(setCookie).toContain('HttpOnly')
  expect(setCookie).toContain('SameSite=Lax')
  expect(setCookie).toContain('Path=/')
  expect(setCookie).toContain('Max-Age=2592000')
  expect(setCookie).not.toContain('; Secure')
  const cookie = setCookie.split(';', 1)[0]
  if (cookie === undefined) throw new Error('sign-in minted no Cookie value')
  const peer = providers[0]!.authenticate({ headers: { host: HOST, cookie } })
  expect(peer).toBeDefined()
  expect(providers[0]!.authenticate({ headers: { host: HOST, cookie: `${cookie}9` } })).toBeUndefined()

  const next = vi.fn(async () => {})
  const entry = response()
  await ctx.waterfall('webserver/request', request({ url: '/', cookie }), entry.res, next)
  expect(next).toHaveBeenCalledOnce()
  expect(entry.state.status).toBeUndefined()

  const signOut = response()
  await route(routes, '/logout').handler(request({ method: 'GET', url: '/logout' }), signOut.res)
  expect(signOut.state.status).toBe(303)
  expect(signOut.state.headers?.['location']).toBe('./login')
  expect(signOut.state.headers?.['set-cookie']).toBe(`${PASSWORD_COOKIE}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax`)

  const refusedLogout = response()
  await route(routes, '/logout').handler(request({ method: 'POST', url: '/logout' }), refusedLogout.res)
  expect(refusedLogout.state.status).toBe(405)
  expect(refusedLogout.state.headers?.['allow']).toBe('GET, HEAD')
})

it('marks the Cookie Secure when the accepting socket serves TLS', async () => {
  const { routes } = await mounted()
  const login = route(routes, '/login')
  const tls = request({ method: 'POST', url: '/login', body: 'password=let+me+in' })
  Object.assign(tls.socket, { encrypted: true })
  const reply = response()
  await login.handler(tls, reply.res)
  expect(reply.state.headers?.['set-cookie']).toContain('; Secure')

  const https = await mounted({ secure: true })
  const httpsReply = response()
  await route(https.routes, '/login').handler(
    request({ method: 'POST', url: '/login', body: 'password=let+me+in' }), httpsReply.res,
  )
  expect(httpsReply.state.headers?.['set-cookie']).toContain('; Secure')
})

it('redirects an unauthenticated entry navigation to the sign-in form', async () => {
  const { ctx } = await mounted()
  const next = vi.fn(async () => {})
  const reply = response()
  await ctx.waterfall('webserver/request', request({ url: '/' }), reply.res, next)
  expect(next).not.toHaveBeenCalled()
  expect(reply.state.status).toBe(303)
  expect(reply.state.headers?.['location']).toBe('./login')
  expect(reply.state.headers?.['cache-control']).toBe('no-store')

  const index = response()
  const indexNext = vi.fn(async () => {})
  await ctx.waterfall('webserver/request', request({ method: 'HEAD', url: '/index.html' }), index.res, indexNext)
  expect(indexNext).not.toHaveBeenCalled()
  expect(index.state.status).toBe(303)
})

it('leaves API paths, assets, and credential-bearing navigations to their owners', async () => {
  const { ctx } = await mounted()
  const targets = [
    '/api/session',
    '/assets/app.js',
    '/product.html',
    '/?token=abc',
    '/?login=qr',
    '/index.html?login=qr',
    '/index.html?token=abc',
  ]
  for (const url of targets) {
    const next = vi.fn(async () => {})
    const reply = response()
    await ctx.waterfall('webserver/request', request({ url }), reply.res, next)
    expect(next, url).toHaveBeenCalledOnce()
    expect(reply.state.status, url).toBeUndefined()
  }
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const next = vi.fn(async () => {})
    await ctx.waterfall('webserver/request', request({ method, url: '/' }), response().res, next)
    expect(next, method).toHaveBeenCalledOnce()
  }
  const noTarget = request()
  noTarget.url = undefined
  const noTargetNext = vi.fn(async () => {})
  await ctx.waterfall('webserver/request', noTarget, response().res, noTargetNext)
  expect(noTargetNext).toHaveBeenCalledOnce()
})

it('leaves the entry page to another provider that already admits the browser', async () => {
  const { ctx, providers, connection } = await mounted()
  providers.push({ authenticate: () => connection.createPeer({ principal: { kind: 'owner' } }) })
  const next = vi.fn(async () => {})
  const reply = response()
  await ctx.waterfall('webserver/request', request({ url: '/' }), reply.res, next)
  expect(next).toHaveBeenCalledOnce()
  expect(reply.state.status).toBeUndefined()

  const failed = await mounted()
  failed.connection.admit = () => ({ rejection: 503 })
  const failedNext = vi.fn(async () => {})
  const failedReply = response()
  await failed.ctx.waterfall('webserver/request', request({ url: '/' }), failedReply.res, failedNext)
  expect(failedNext).toHaveBeenCalledOnce()
  expect(failedReply.state.status).toBeUndefined()
})

it('abandons the redirect when the carrier or the caller is already gone', async () => {
  const { ctx } = await mounted()
  const destroyed = request({ url: '/' })
  destroyed.socket.destroy()
  const destroyedNext = vi.fn(async () => {})
  const destroyedReply = response()
  await ctx.waterfall('webserver/request', destroyed, destroyedReply.res, destroyedNext)
  expect(destroyedNext).not.toHaveBeenCalled()
  expect(destroyedReply.state.status).toBeUndefined()

  const closedNext = vi.fn(async () => {})
  const closedReply = response(true)
  await ctx.waterfall('webserver/request', request({ url: '/' }), closedReply.res, closedNext)
  expect(closedNext).not.toHaveBeenCalled()
  expect(closedReply.state.status).toBeUndefined()

  const aborted = request({ url: '/' })
  Object.defineProperty(aborted, 'signal', { value: AbortSignal.abort() })
  const abortedNext = vi.fn(async () => {})
  const abortedReply = response()
  await ctx.waterfall('webserver/request', aborted, abortedReply.res, abortedNext)
  expect(abortedNext).not.toHaveBeenCalled()
  expect(abortedReply.state.status).toBeUndefined()
})

it('refuses a sign-in after the address spends its failure budget', async () => {
  const { routes } = await mounted()
  const login = route(routes, '/login')
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const reply = response()
    await login.handler(request({ method: 'POST', url: '/login', body: 'password=wrong' }), reply.res)
    expect(reply.state.status, String(attempt)).toBe(401)
  }
  const blocked = response()
  await login.handler(request({ method: 'POST', url: '/login', body: 'password=wrong' }), blocked.res)
  expect(blocked.state.status).toBe(429)
  expect(blocked.state.body).toContain('Too many failed attempts. Try again later.')

  const accepted = response()
  await login.handler(request({ method: 'POST', url: '/login', body: 'password=let+me+in' }), accepted.res)
  expect(accepted.state.status).toBe(429)
})

it('refuses an oversized sign-in body and an unreadable request', async () => {
  const { routes } = await mounted()
  const login = route(routes, '/login')

  const oversized = response()
  await login.handler(
    request({ method: 'POST', url: '/login', body: `password=${'a'.repeat(4 * 1024)}` }),
    oversized.res,
  )
  expect(oversized.state.status).toBe(413)
  expect(oversized.state.body).toContain('The sign-in request was too large.')

  const failing = request({ method: 'POST', url: '/login' })
  const pending = login.handler(failing, response().res)
  failing.emit('error', new Error('connection reset'))
  await expect(pending).rejects.toThrow('connection reset')
})

it('refuses a sign-in the carrier cannot bind to a Host', async () => {
  const { routes } = await mounted()
  const reply = response()
  await route(routes, '/login').handler(
    request({ method: 'POST', url: '/login', host: null, body: 'password=let+me+in' }),
    reply.res,
  )
  expect(reply.state.status).toBe(400)
  expect(reply.state.headers?.['set-cookie']).toBeUndefined()
})

it('stays disabled without the configured password variable', async () => {
  const { providers, routes, credentials, ctx } = await mounted({ disabled: true })
  expect(routes).toHaveLength(0)
  expect(providers).toHaveLength(0)
  expect(credentials.modifies).toBe(0)
  expect(ctx.logger.buffer.some(message => String(message.args[0]).includes(ENV_NAME))).toBe(true)
  const next = vi.fn(async () => {})
  const reply = response()
  await ctx.waterfall('webserver/request', request({ url: '/' }), reply.res, next)
  expect(next).toHaveBeenCalledOnce()
  expect(reply.state.status).toBeUndefined()
})

it('removes its routes, middleware, and provider when the plugin unloads', async () => {
  const { ctx, fiber, providers, routes } = await mounted()
  expect(routes).toHaveLength(2)
  await fiber.dispose()
  expect(providers).toHaveLength(0)
  expect(routes).toHaveLength(0)
  const next = vi.fn(async () => {})
  const reply = response()
  await ctx.waterfall('webserver/request', request({ url: '/' }), reply.res, next)
  expect(next).toHaveBeenCalledOnce()
  expect(reply.state.status).toBeUndefined()
})

