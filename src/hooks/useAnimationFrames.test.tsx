// The preview player is a hook over requestAnimationFrame, so these tests
// drive the frame callbacks by hand rather than waiting on real time.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { useAnimationFrames } from './useAnimationFrames'
import {
  calculateDurationMs,
  generateAnimationSteps,
  getDefaultConfig,
  interpolateFrameAtTime,
} from '../lib/animationEngine'
import type { AnimationConfig } from '../lib/types'

const PREVIEW_FPS = 15
const FRAME_DURATION = 1000 / PREVIEW_FPS

let callbacks: Map<number, FrameRequestCallback>
let nextId: number

// Runs the oldest queued animation frame, as the browser would on its next
// paint, and lets React flush whatever state it set.
function runFrame(timestamp: number) {
  const next = callbacks.entries().next()
  if (next.done) throw new Error('no animation frame is scheduled')
  const [id, callback] = next.value
  callbacks.delete(id)
  act(() => callback(timestamp))
}

function geometry(config: AnimationConfig) {
  const steps = generateAnimationSteps(config)
  const durationMs = calculateDurationMs(steps)
  return { steps, durationMs, totalFrames: Math.ceil((durationMs / 1000) * PREVIEW_FPS) }
}

beforeEach(() => {
  callbacks = new Map()
  nextId = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callbacks.set(++nextId, callback)
    return nextId
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    callbacks.delete(id)
  })
  vi.spyOn(performance, 'now').mockReturnValue(0)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useAnimationFrames', () => {
  it('derives geometry from the config on the first render', () => {
    const config = getDefaultConfig()
    const { result } = renderHook(() => useAnimationFrames(config))
    const expected = geometry(config)

    expect(result.current.totalFrames).toBe(expected.totalFrames)
    expect(result.current.durationMs).toBe(expected.durationMs)
    expect(result.current.currentFrame).toBe(0)
    expect(result.current.frameState).toEqual(interpolateFrameAtTime(expected.steps, 0))
  })

  it('advances one frame per frame duration and wraps at the end', () => {
    const config = getDefaultConfig()
    const { result } = renderHook(() => useAnimationFrames(config))

    runFrame(FRAME_DURATION - 1)
    expect(result.current.currentFrame).toBe(0)

    runFrame(FRAME_DURATION + 1)
    expect(result.current.currentFrame).toBe(1)

    runFrame(FRAME_DURATION * 2 + 2)
    expect(result.current.currentFrame).toBe(2)

    act(() => result.current.setFrame(result.current.totalFrames - 1))
    runFrame(FRAME_DURATION * 3 + 3)
    expect(result.current.currentFrame).toBe(0)
  })

  it('restarts from frame 0 when the config changes', () => {
    const config = getDefaultConfig()
    const { result, rerender } = renderHook(
      ({ current }: { current: AnimationConfig }) => useAnimationFrames(current),
      { initialProps: { current: config } },
    )

    runFrame(FRAME_DURATION)
    expect(result.current.currentFrame).toBe(1)

    const next = { ...config, name: 'A longer name, so the duration changes' }
    rerender({ current: next })

    expect(result.current.currentFrame).toBe(0)
    expect(result.current.totalFrames).toBe(geometry(next).totalFrames)
    expect(result.current.durationMs).toBe(geometry(next).durationMs)
  })

  it('stops scheduling frames while paused and resumes on play', () => {
    const config = getDefaultConfig()
    const { result } = renderHook(() => useAnimationFrames(config))
    expect(callbacks.size).toBe(1)

    act(() => result.current.pause())
    expect(result.current.isPlaying).toBe(false)
    expect(callbacks.size).toBe(0)

    act(() => result.current.play())
    expect(result.current.isPlaying).toBe(true)
    expect(callbacks.size).toBe(1)
  })

  it('restart rewinds to the first frame and resumes playback', () => {
    const config = getDefaultConfig()
    const { result } = renderHook(() => useAnimationFrames(config))

    runFrame(FRAME_DURATION)
    act(() => result.current.pause())
    act(() => result.current.restart())

    expect(result.current.currentFrame).toBe(0)
    expect(result.current.isPlaying).toBe(true)
  })
})
