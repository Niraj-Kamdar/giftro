// Toasts: announced politely, dismissible, short-lived, and harmless where
// there is no viewport.

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from './Toast'
import { useToast, type ToastTone } from './toast-context'

function Trigger({ message = 'Saved', tone }: { message?: string; tone?: ToastTone }) {
  const toast = useToast()
  return (
    <button type="button" onClick={() => toast(message, tone)}>
      fire
    </button>
  )
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('Toast', () => {
  it('shows a message in a polite live region and dismisses on the button', () => {
    render(
      <ToastProvider>
        <Trigger message="Copied to clipboard" tone="success" />
      </ToastProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'fire' }))
    expect(screen.getByText('Copied to clipboard')).toBeTruthy()
    expect(document.querySelector('[aria-live="polite"]')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /dismiss notification/i }))
    expect(screen.queryByText('Copied to clipboard')).toBeNull()
  })

  it('goes away on its own', () => {
    vi.useFakeTimers()
    render(
      <ToastProvider timeout={1000}>
        <Trigger />
      </ToastProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'fire' }))
    expect(screen.getByText('Saved')).toBeTruthy()

    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(screen.queryByText('Saved')).toBeNull()
  })

  it('keeps only the newest three', () => {
    function Burst() {
      const toast = useToast()
      return (
        <button
          type="button"
          onClick={() => ['one', 'two', 'three', 'four'].forEach((message) => toast(message))}
        >
          burst
        </button>
      )
    }

    render(
      <ToastProvider>
        <Burst />
      </ToastProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'burst' }))

    expect(screen.queryByText('one')).toBeNull()
    for (const message of ['two', 'three', 'four']) {
      expect(screen.getByText(message)).toBeTruthy()
    }
    expect(document.querySelectorAll('.toast-in')).toHaveLength(3)
  })

  it('is a no-op outside a provider rather than a crash', () => {
    render(<Trigger />)
    expect(() => fireEvent.click(screen.getByRole('button', { name: 'fire' }))).not.toThrow()
  })
})
