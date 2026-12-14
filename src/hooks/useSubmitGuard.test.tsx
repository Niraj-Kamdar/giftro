/**
 * The submit guard, on its own: the button's disabled state is a render behind,
 * and this is the part that is not.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useSubmitGuard } from './useSubmitGuard'

afterEach(cleanup)

describe('useSubmitGuard', () => {
  it('ignores a second submission until the first settles', async () => {
    let calls = 0
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))

    function Probe() {
      const run = useSubmitGuard()
      return (
        <button
          type="button"
          onClick={() => {
            // Two clicks in one turn, before anything re-renders: exactly the
            // double click a disabled attribute cannot catch.
            void run(async () => {
              calls += 1
              await gate
            })
            void run(async () => {
              calls += 1
            })
          }}
        >
          go
        </button>
      )
    }

    render(<Probe />)
    fireEvent.click(screen.getByRole('button'))

    expect(calls).toBe(1)

    await act(async () => {
      release()
    })

    // Once the first is done the guard is armed again.
    fireEvent.click(screen.getByRole('button'))
    expect(calls).toBe(2)
  })

  it('releases the guard when the work throws, so a retry is possible', async () => {
    let attempts = 0
    function Probe() {
      const run = useSubmitGuard()
      return (
        <button
          type="button"
          onClick={() => {
            void run(async () => {
              attempts += 1
              throw new Error('nope')
            }).catch(() => {})
          }}
        >
          go
        </button>
      )
    }

    render(<Probe />)
    await act(async () => {
      fireEvent.click(screen.getByRole('button'))
    })
    expect(attempts).toBe(1)

    // The rejection settled the guard in between clicks, so this one runs.
    await act(async () => {
      fireEvent.click(screen.getByRole('button'))
    })
    expect(attempts).toBe(2)
  })
})
