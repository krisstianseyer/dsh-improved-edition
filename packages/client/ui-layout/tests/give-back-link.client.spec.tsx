// @vitest-environment jsdom
/** The shell status bar carries the support link; the build version lives in the sidebar footer. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { GiveBackLink } from '../src/client/GiveBackLink.tsx'

afterEach(() => {
  cleanup()
})

/** Locale seat: the link label is the only copy the component owns. */
const t = ((key: string) => key) as never

describe('GiveBackLink', () => {
  it('renders the support link', () => {
    render(<GiveBackLink t={t} />)

    expect(screen.getByRole('link', { name: 'giveBack' }).getAttribute('href')).toBe('https://ko-fi.com/krisstian')
    expect(screen.queryByText(/^v\d/u)).toBeNull()
  })
})
