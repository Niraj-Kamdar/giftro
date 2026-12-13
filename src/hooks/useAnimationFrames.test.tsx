import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDefaultConfig } from '../lib/animationEngine'
import { useAnimationFrames } from './useAnimationFrames'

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

describe('useAnimationFrames', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('does not autoplay under reduced motion, but keeps play available', () => {
    mockReducedMotion(true)
    window.requestAnimationFrame = vi.fn(() => 1)
    window.cancelAnimationFrame = vi.fn()

    const { result } = renderHook(() => useAnimationFrames(getDefaultConfig()))

    expect(result.current.isPlaying).toBe(false)

    act(() => result.current.play())
    expect(result.current.isPlaying).toBe(true)
  })

  it('autoplays by default', () => {
    mockReducedMotion(false)

    const { result } = renderHook(() => useAnimationFrames(getDefaultConfig()))

    expect(result.current.isPlaying).toBe(true)
  })
})
