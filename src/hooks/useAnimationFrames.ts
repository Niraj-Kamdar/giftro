import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { generateAnimationSteps, calculateDurationMs, interpolateFrameAtTime } from '../lib/animationEngine'
import { type AnimationConfig, type FrameState, type AnimationStep } from '../lib/types'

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

interface AnimationGeometry {
  steps: AnimationStep[]
  durationMs: number
  totalFrames: number
}

function deriveGeometry(config: AnimationConfig): AnimationGeometry {
  const steps = generateAnimationSteps(config)
  const durationMs = calculateDurationMs(steps)
  // Preview uses fixed FPS, calculate how many frames that gives us
  return { steps, durationMs, totalFrames: Math.ceil((durationMs / 1000) * PREVIEW_FPS) }
}

export function useAnimationFrames(config: AnimationConfig): UseAnimationFramesReturn {
  const [isPlaying, setIsPlaying] = useState(true)
  // The frame is kept together with the config it was counted against, so a new
  // config reads as frame 0 without an effect having to reset it: a count from
  // a previous animation is simply never returned. `restart`, `setFrame` and
  // the animation loop stamp the config they are counting for when they write.
  const [frameCount, setFrameCount] = useState({ config, frame: 0 })
  const animationRef = useRef<number | null>(null)
  const lastFrameTimeRef = useRef<number>(0)

  // Geometry is derived during render, not pushed into state from an effect:
  // `config` is its only input, and an effect would paint one frame with the
  // previous animation's steps before the new ones arrived.
  const { steps, durationMs, totalFrames } = useMemo(
    () => deriveGeometry(config),
    [config],
  )
  const currentFrame = frameCount.config === config ? frameCount.frame : 0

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
        setFrameCount((prev) => {
          // A config change between renders restarts the count rather than
          // carrying the old animation's position into the new one.
          const frame = prev.config === config ? prev.frame : 0
          const next = frame + 1
          return { config, frame: next >= totalFrames ? 0 : next }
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
  }, [isPlaying, totalFrames, config])

  // Convert current frame to time and get frame state
  const timeMs = (currentFrame / PREVIEW_FPS) * 1000
  const frameState = interpolateFrameAtTime(steps, timeMs)

  const play = useCallback(() => setIsPlaying(true), [])
  const pause = useCallback(() => setIsPlaying(false), [])
  const restart = useCallback(() => {
    setFrameCount({ config, frame: 0 })
    setIsPlaying(true)
  }, [config])
  const setFrame = useCallback((frame: number) => {
    setFrameCount({
      config,
      frame: Math.max(0, Math.min(frame, totalFrames - 1)),
    })
  }, [config, totalFrames])

  return {
    currentFrame,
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
