// Focus goes into the dialog, stays there, and comes back.

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { useFocusTrap } from './useFocusTrap'

function Dialog({ open }: { open: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref, open)
  if (!open) return null
  return (
    <div ref={ref} role="dialog" aria-label="Test dialog">
      <button type="button">first</button>
      <button type="button">last</button>
    </div>
  )
}

function Harness() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        open
      </button>
      <Dialog open={open} />
      <button type="button" onClick={() => setOpen(false)}>
        close
      </button>
    </>
  )
}

afterEach(cleanup)

describe('useFocusTrap', () => {
  it('moves focus to the first control, wraps Tab, and restores on close', () => {
    render(<Harness />)

    const open = screen.getByRole('button', { name: 'open' })
    open.focus()
    fireEvent.click(open)

    const first = screen.getByRole('button', { name: 'first' })
    const last = screen.getByRole('button', { name: 'last' })
    expect(document.activeElement).toBe(first)

    // Forward from the last wraps to the first; backward from the first wraps
    // to the last.
    last.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(first)

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)

    fireEvent.click(screen.getByRole('button', { name: 'close' }))
    expect(document.activeElement).toBe(open)
  })
})
