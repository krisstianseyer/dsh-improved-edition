/** Real Loader composition exercises the password provider as an independent authentication plugin. */
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import LocalCredentials from '@deepseek-ai/dsh-credentials-local'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import { expect, it, onTestFinished } from 'vitest'
import * as Password from '../src/index.ts'

const PASSWORD = 'open sesame'
const FORM = 'application/x-www-form-urlencoded'

/** Loader-composed credentials, WebServer, Connection, and the password provider on an OS-assigned port. */
/** The Connection authentication member these assertions read without the service augmentation. */
interface AuthenticationSlice {
  authenticate(request: { headers: Record<string, string> }): unknown
}

async function composed(password: string): Promise<{ ctx: Context; origin: string }> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-password-plugin-'))
  const ctx = new Context()
  const variable = `DSH_TEST_SERVER_PASSWORD_${randomUUID().replaceAll('-', '_').toUpperCase()}`
  process.env[variable] = password
  onTestFinished(async () => {
    Reflect.deleteProperty(process.env, variable)
    await ctx.fiber.dispose()
    if (!isAbsolute(root) || dirname(root) !== resolve(tmpdir()) || !basename(root).startsWith('dsh-password-plugin-')) {
      throw new Error(`refusing unexpected fixture cleanup path: ${root}`)
    }
    await rm(root, { recursive: true, force: true })
  })
  const path = join(root, 'cordis.yml')
  await writeFile(path, [
    { name: 'cordis:credentials', config: { path: join(root, '.credentials.yaml'), watch: false } },
    { name: 'cordis:webserver', config: { host: '127.0.0.1', port: 0 } },
    { name: 'cordis:connection' },
    {
      id: 'password',
      name: 'cordis:password',
      config: { passwordVariable: variable, realmLabel: 'Test Harness' },
    },
  ].map(row => `- ${JSON.stringify(row)}`).join('\n') + '\n')
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, {
    include: Include,
    credentials: LocalCredentials,
    webserver: WebServer,
    connection: Connection,
    password: Password,
  })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(path).href } })
  await ctx.loader.await()
  return { ctx, origin: `http://127.0.0.1:${String(ctx.webServer.port)}` }
}

/** Submit the sign-in form without following its redirect. */
async function signIn(origin: string, password: string): Promise<Response> {
  return fetch(new URL('/login', origin), {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': FORM },
    body: `password=${encodeURIComponent(password)}`,
  })
}

it('signs a browser in with the server password and lets its Cookie reach an owner-only route', async () => {
  const { ctx, origin } = await composed(PASSWORD)
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/owner.html',
    auth: 'required',
    resource: async (_request, peer) => Response.json({ id: peer?.id }),
  }))

  const form = await fetch(new URL('/login', origin))
  expect(form.status).toBe(200)
  expect(form.headers.get('content-type')).toBe('text/html; charset=utf-8')
  expect(await form.text()).toContain('autocomplete="current-password"')

  const redirect = await fetch(new URL('/', origin), { redirect: 'manual' })
  expect(redirect.status).toBe(303)
  expect(redirect.headers.get('location')).toBe('./login')

  const refused = await signIn(origin, 'not the password')
  expect(refused.status).toBe(401)
  expect(refused.headers.get('set-cookie')).toBeNull()
  expect(await refused.text()).toContain('Incorrect password. Try again.')

  const accepted = await signIn(origin, PASSWORD)
  expect(accepted.status).toBe(303)
  expect(accepted.headers.get('location')).toBe('./')
  const cookie = accepted.headers.get('set-cookie')?.split(';', 1)[0]
  if (cookie === undefined) throw new Error('sign-in minted no Cookie')

  const owner = await fetch(new URL('/owner.html', origin), { headers: { cookie } })
  expect(owner.status).toBe(200)
  const admitted: unknown = await owner.json()
  if (typeof admitted !== 'object' || admitted === null) throw new Error('owner route answered no object')
  expect(typeof (admitted as { id?: unknown }).id).toBe('string')

  expect((await fetch(new URL('/owner.html', origin))).status).toBe(401)
  const reentry = await fetch(new URL('/', origin), { redirect: 'manual', headers: { cookie } })
  expect(reentry.status).toBe(404)
  // The Local Context has no Connection augmentation here, so name the slice this assertion reads.
  const authentication = ctx.connection.authentication as AuthenticationSlice
  const admittedAgain = authentication.authenticate({
    headers: { host: origin.replace(/^https?:\/\//u, ''), cookie },
  })
  expect(typeof admittedAgain).toBe('object')
  expect(admittedAgain).not.toBeNull()
})

it('keeps the Host reachable when the configured password is empty', async () => {
  const { ctx, origin } = await composed('')
  expect((await fetch(new URL('/login', origin), { redirect: 'manual' })).status).toBe(404)
  expect((await fetch(new URL('/', origin), { redirect: 'manual' })).status).toBe(404)
  expect(ctx.connection.authentication.authenticate({
    headers: { host: new URL(origin).host },
  })).toEqual({ rejection: 401 })
})



