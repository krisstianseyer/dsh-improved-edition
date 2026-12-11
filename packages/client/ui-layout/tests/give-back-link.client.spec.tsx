// @vitest-environment jsdom
/** The shell status bar shows the running build's version beside the support link. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GiveBackLink } from '../src/client/GiveBackLink.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

/** Locale seat: the link label is the only copy the component owns. */
const t = ((key: string) => key) as never

describe('GiveBackLink', () => {
  it('renders the build identity and the support link', () => {
    vi.stubEnv('DSH_CLIENT_VERSION', '1.5.0')
    vi.stubEnv('DSH_CLIENT_COMMIT_HASH', '3b9bd46')
    render(<GiveBackLink t={t} />)

    const version = screen.getByText('v1.5.0-3b9bd46')
    expect(version.getAttribute('data-build-version')).not.toBeNull()
    expect(version.getAttribute('title')).toBe('v1.5.0-3b9bd46')
    expect(screen.getByRole('link', { name: 'giveBack' }).getAttribute('href')).toBe('https://ko-fi.com/krisstian')
  })

  it('marks a dirty build and omits an absent commit', () => {
    vi.stubEnv('DSH_CLIENT_VERSION', '1.5.0')
    vi.stubEnv('DSH_CLIENT_GIT_DIRTY', 'true')
    render(<GiveBackLink t={t} />)
    expect(screen.getByText('v1.5.0-dirty')).toBeTruthy()
  })

  it('renders the link alone for a build that recorded no version', () => {
    render(<GiveBackLink t={t} />)
    expect(screen.queryByText(/^v\d/u)).toBeNull()
    expect(screen.getByRole('link', { name: 'giveBack' })).toBeTruthy()
  })
})
