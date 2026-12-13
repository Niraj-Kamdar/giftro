import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { generateAnimationSteps, calculateDurationMs, interpolateFrameAtTime } from '../lib/animationEngine'
import { type AnimationConfig, type FrameState } from '../lib/types'
import { usePrefersReducedMotion } from './usePrefersReducedMotion'

interface UseAnimationFramesReturn {
  currentFrame: number
  totalFrames: number
  durationMs: number
  frameState: FrameState
  isPlaying: boolean
  play: () => void
  pause: () => void
  restart: () => void
  setFrame: (frame: number) => void
}

// Preview uses a fixed FPS for smooth real-time playback
const PREVIEW_FPS = 15
const FRAME_DURATION = 1000 / PREVIEW_FPS

export function useAnimationFrames(config: AnimationConfig): UseAnimationFramesReturn {
  // Steps and duration are derived from the config, not stored: keeping them in
  // state meant an effect wrote four pieces of state on every slider tick,
  // which is a second render per change and a restart that the config change
  // already implies. Memoising gives the same answer without the cascade.
  const { steps, durationMs, totalFrames } = useMemo(() => {
    const nextSteps = generateAnimationSteps(config)
    const nextDurationMs = calculateDurationMs(nextSteps)
    return {
      steps: nextSteps,
      durationMs: nextDurationMs,
      totalFrames: Math.ceil((nextDurationMs / 1000) * PREVIEW_FPS),
    }
  }, [config])

  const [currentFrame, setCurrentFrame] = useState(0)
  // Reduced motion pauses autoplay, but never takes the play button away: the
  // preference is about motion nobody asked for, not about refusing a request.
  // `null` means "follow the preference"; a click overrides it.
  const reducedMotion = usePrefersReducedMotion()
  const [playOverride, setPlayOverride] = useState<boolean | null>(null)
  const isPlaying = playOverride ?? !reducedMotion
  const animationRef = useRef<number | null>(null)
  const lastFrameTimeRef = useRef<number>(0)

  // Animation loop
  useEffect(() => {
    if (!isPlaying || totalFrames === 0) {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current)
        animationRef.current = null
      }
      return
    }

    const animate = (timestamp: number) => {
      if (timestamp - lastFrameTimeRef.current >= FRAME_DURATION) {
        setCurrentFrame((prev) => {
          const next = prev + 1
          return next >= totalFrames ? 0 : next
        })
        lastFrameTimeRef.current = timestamp
      }
      animationRef.current = requestAnimationFrame(animate)
    }

    lastFrameTimeRef.current = performance.now()
    animationRef.current = requestAnimationFrame(animate)

    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current)
        animationRef.current = null
      }
    }
  }, [isPlaying, totalFrames])

  // A config change can shorten the loop under the current frame; wrapping it
  // here keeps the time inside the new duration without an effect to reset it.
  const frame = totalFrames > 0 ? currentFrame % totalFrames : 0

  // Convert current frame to time and get frame state
  const timeMs = (frame / PREVIEW_FPS) * 1000
  const frameState = interpolateFrameAtTime(steps, timeMs)

  const play = useCallback(() => setPlayOverride(true), [])
  const pause = useCallback(() => setPlayOverride(false), [])
  const restart = useCallback(() => {
    setCurrentFrame(0)
    setPlayOverride(true)
  }, [])
  const setFrame = useCallback(
    (next: number) => {
      setCurrentFrame(Math.max(0, Math.min(next, totalFrames - 1)))
    },
    [totalFrames],
  )

  return {
    currentFrame: frame,
    totalFrames,
    durationMs,
    frameState,
    isPlaying,
    play,
    pause,
    restart,
    setFrame,
  }
}
