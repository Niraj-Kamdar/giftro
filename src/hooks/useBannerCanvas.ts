// Drives a canvas from an AnimationConfig. Shared by the banner panel on a
// sheet and the live preview in the banner editor, so the thing you tune in the
// editor is drawn by exactly the code that draws it on the sheet.

import { useEffect, useRef } from 'react'
import { useAnimationFrames } from './useAnimationFrames'
import { renderFrame } from '../lib/canvasRenderer'
import {
  createBackgroundState,
  updateBackgroundState,
  type BackgroundState,
} from '../lib/backgroundRenderer'
import type { AnimationConfig } from '../lib/types'

export function useBannerCanvas(config: AnimationConfig) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const backgroundRef = useRef<BackgroundState | null>(null)
  const { frameState, isPlaying, play, pause, durationMs } = useAnimationFrames(config)

  const { width, height } = config.background

  useEffect(() => {
    backgroundRef.current = createBackgroundState(config.background.type, width, height)
  }, [config.background.type, width, height])

  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d')
    if (!ctx) return

    // The renderer leaves shadow and composite state behind, so reset before
    // every frame rather than trusting whatever the last draw left set.
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    ctx.shadowBlur = 0

    if (backgroundRef.current) {
      backgroundRef.current = updateBackgroundState(backgroundRef.current, width, height)
    }

    renderFrame(ctx, frameState, backgroundRef.current, {
      width,
      height,
      font: config.font,
      backgroundColor: config.background.color,
    })
  }, [config, frameState, width, height])

  return { canvasRef, isPlaying, play, pause, durationMs, width, height }
}
