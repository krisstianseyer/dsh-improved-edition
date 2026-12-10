/** Permanent Session deletion in the Segment store, including fork sharing. @module */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, onTestFinished } from 'vitest'
import { SessionPersistenceNotFoundError } from '@deepseek-ai/dsh-session-persistence'
import { SessionSeq } from '@deepseek-ai/dsh-session'
import { meta, oneTurnLog } from '../../session-persistence/tests/contract.ts'
import { forkSession, sqliteLogs } from './fixtures/store.ts'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-sqlite-delete-'))
  const path = join(root, 'sessions.sqlite')
  const store = sqliteLogs(path, root)
  const inspect = new DatabaseSync(path)
  onTestFinished(async () => {
    try { await store.close() }
    finally { if (inspect.isOpen) inspect.close(); await rm(root, { recursive: true, force: true }) }
  })
  await store.start()
  const write = async (id: string, history: ReturnType<typeof oneTurnLog>) => {
    const handle = await store.create(meta(id, '/work'))
    try { await handle.append(history) } finally { await handle.close() }
  }
  return { store, inspect, write }
}

it('deletes a Session and keeps a forked child readable', async () => {
  const f = await fixture()
  const history = oneTurnLog()
  const parent = meta('parent', '/work')
  const childHeader = meta('child', '/work')
  await f.write('parent', history)
  await forkSession(f.store, parent.id, childHeader.id, history.slice(0, 4))

  expect(await f.store.delete(parent.id)).toBe(true)
  await expect(f.store.open(parent.id, 'read')).rejects.toBeInstanceOf(SessionPersistenceNotFoundError)

  const child = await f.store.open(childHeader.id, 'read')
  try {
    const restored = await child.read()
    expect(restored.events.map(event => event.seq)).toEqual([SessionSeq(0), SessionSeq(1), SessionSeq(2), SessionSeq(3), SessionSeq(4)])
  } finally { await child.close() }

  expect(await f.store.delete(childHeader.id)).toBe(true)
  expect(await f.store.delete(childHeader.id)).toBe(false)
  expect(f.inspect.prepare('SELECT count(*) AS count FROM sessions').get()).toEqual({ count: 0 })
  expect(f.inspect.prepare('SELECT count(*) AS count FROM events').get()).toEqual({ count: 0 })
  expect(f.inspect.prepare('SELECT count(*) AS count FROM segments').get()).toEqual({ count: 0 })
  expect(f.inspect.prepare('SELECT count(*) AS count FROM segment_paths').get()).toEqual({ count: 0 })
})

it('refuses to delete a Session that a live writer still owns', async () => {
  const f = await fixture()
  const live = meta('live', '/work')
  const writer = await f.store.create(live)
  await expect(f.store.delete(live.id)).rejects.toMatchObject({ name: 'SessionAlreadyOwnedError' })
  await writer.close()
})
