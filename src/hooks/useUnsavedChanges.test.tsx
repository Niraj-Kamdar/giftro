// The editor guard: a reload is warned about, an in-app link is confirmed, and
// a clean editor is left alone.

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useUnsavedChanges } from './useUnsavedChanges'

function Page({ dirty, confirm }: { dirty: boolean; confirm: (message: string) => boolean }) {
  useUnsavedChanges(dirty, { confirm })
  return <a href="/somewhere-else">leave</a>
}

function unload(): Event {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event
}

afterEach(cleanup)

describe('useUnsavedChanges', () => {
  it('does nothing while the editor is clean', () => {
    const confirm = vi.fn(() => true)
    render(<Page dirty={false} confirm={confirm} />)

    expect(unload().defaultPrevented).toBe(false)
    fireEvent.click(screen.getByRole('link', { name: 'leave' }))
    expect(confirm).not.toHaveBeenCalled()
  })

  it('asks the browser to confirm a reload while dirty', () => {
    render(<Page dirty confirm={() => true} />)

    // jsdom does not model the prompt itself; what matters is that the event
    // is cancelled, which is what makes the browser offer its own dialog.
    expect(unload().defaultPrevented).toBe(true)
  })

  it('confirms before an in-app link, and lets it through only when accepted', () => {
    const confirm = vi.fn(() => false)
    const { unmount } = render(<Page dirty confirm={confirm} />)

    const blocked = fireEvent.click(screen.getByRole('link', { name: 'leave' }))
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('unsaved changes'))
    expect(blocked).toBe(false)

    unmount()
    // Accepting lets the click through; jsdom then complains that it cannot
    // navigate, which is the harness talking, not the app.
    const navigation = vi.spyOn(console, 'error').mockImplementation(() => {})
    const accepted = vi.fn(() => true)
    render(<Page dirty confirm={accepted} />)
    expect(fireEvent.click(screen.getByRole('link', { name: 'leave' }))).toBe(true)
    expect(accepted).toHaveBeenCalled()
    navigation.mockRestore()
  })

  it('stops listening once the draft is saved', () => {
    const confirm = vi.fn(() => true)
    const { rerender } = render(<Page dirty confirm={confirm} />)
    rerender(<Page dirty={false} confirm={confirm} />)

    fireEvent.click(screen.getByRole('link', { name: 'leave' }))
    expect(confirm).not.toHaveBeenCalled()
    expect(unload().defaultPrevented).toBe(false)
  })
})
