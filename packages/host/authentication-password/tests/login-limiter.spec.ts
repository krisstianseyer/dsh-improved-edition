/** Failure accounting and setback pacing of the server-password form. */
import { expect, it } from 'vitest'
import { LoginLimiter } from '../src/login-limiter.ts'

const ADDRESS = '203.0.113.7'
const START = 1_800_000_000_000
const WINDOW = 10 * 60 * 1000

it('admits ten failures inside one window and refuses the next attempt', () => {
  const limiter = new LoginLimiter()
  expect(limiter.exceeded(ADDRESS, START)).toBe(false)
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    expect(limiter.exceeded(ADDRESS, START + attempt)).toBe(false)
    limiter.recordFailure(ADDRESS, START + attempt)
  }
  expect(limiter.exceeded(ADDRESS, START + 20)).toBe(true)
  expect(limiter.exceeded('198.51.100.9', START + 20)).toBe(false)
})

it('paces refusals by a capped setback that grows with consecutive failures', () => {
  const limiter = new LoginLimiter()
  const setbacks = Array.from({ length: 6 }, (_, index) => limiter.recordFailure(ADDRESS, START + index))
  expect(setbacks).toEqual([25, 50, 75, 100, 100, 100])
})

it('forgets one address after a successful sign-in', () => {
  const limiter = new LoginLimiter()
  for (let attempt = 0; attempt < 10; attempt += 1) limiter.recordFailure(ADDRESS, START)
  expect(limiter.exceeded(ADDRESS, START)).toBe(true)
  limiter.clearAddress(ADDRESS)
  expect(limiter.exceeded(ADDRESS, START)).toBe(false)
})

it('drops every record when the plugin unloads', () => {
  const limiter = new LoginLimiter()
  for (let attempt = 0; attempt < 10; attempt += 1) limiter.recordFailure(ADDRESS, START)
  limiter.clear()
  expect(limiter.exceeded(ADDRESS, START)).toBe(false)
})

it('forgets failures whose window has passed', () => {
  const limiter = new LoginLimiter()
  for (let attempt = 0; attempt < 10; attempt += 1) limiter.recordFailure(ADDRESS, START)
  expect(limiter.exceeded(ADDRESS, START + WINDOW - 1)).toBe(true)
  expect(limiter.exceeded(ADDRESS, START + WINDOW)).toBe(false)
  expect(limiter.recordFailure(ADDRESS, START + WINDOW)).toBe(25)
  expect(limiter.exceeded(ADDRESS, START + WINDOW)).toBe(false)
})
