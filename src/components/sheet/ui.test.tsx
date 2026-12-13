import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Scramble } from './ui'

const QUERY = '(prefers-reduced-motion: reduce)'

function mockReducedMotion(matches: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query === QUERY ? matches : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

describe('Scramble', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('starts no interval when the visitor asked for reduced motion', () => {
    mockReducedMotion(true)
    const { container } = render(<Scramble text="GIFTRO" />)

    expect(container.textContent).toBe('GIFTRO')
    // The effect is the only thing that would schedule one.
    expect(vi.getTimerCount()).toBe(0)
  })

  it('still scrambles when no preference is set', () => {
    mockReducedMotion(false)
    render(<Scramble text="GIFTRO" />)

    expect(vi.getTimerCount()).toBe(1)
  })
})
