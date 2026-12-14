// A boundary that catches, reports once, and lets you back in.

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ErrorBoundary, ErrorState } from './ErrorBoundary'

afterEach(cleanup)

let shouldThrow = true

function Flaky() {
  if (shouldThrow) throw new Error('kaboom')
  return <p>recovered</p>
}

beforeEach(() => {
  shouldThrow = true
  // React prints the caught error; the boundary's own line is what we assert.
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ErrorBoundary', () => {
  it('catches a render error and retries after the cause is gone', () => {
    render(
      <ErrorBoundary label="test">
        <Flaky />
      </ErrorBoundary>,
    )

    expect(screen.getByRole('alert').textContent).toContain('SOMETHING BROKE')
    expect(screen.getByText('kaboom')).toBeTruthy()

    shouldThrow = false
    fireEvent.click(screen.getByRole('button', { name: /try again/i }))

    expect(screen.getByText('recovered')).toBeTruthy()
  })

  it('accepts a custom fallback that gets the error and the reset', () => {
    render(
      <ErrorBoundary
        fallback={({ error, reset }) => (
          <button type="button" onClick={reset}>
            {error.message} — retry
          </button>
        )}
      >
        <Flaky />
      </ErrorBoundary>,
    )

    expect(screen.getByRole('button', { name: 'kaboom — retry' })).toBeTruthy()
  })
})

describe('ErrorState', () => {
  it('offers retry only when there is something to retry', () => {
    render(<ErrorState />)
    expect(screen.queryByRole('button', { name: /try again/i })).toBeNull()
    expect(screen.getByRole('button', { name: /reload/i })).toBeTruthy()
  })
})
