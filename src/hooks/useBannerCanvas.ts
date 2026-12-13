// Drives a canvas from an AnimationConfig. Shared by the banner panel on a
// sheet and the live preview in the banner editor, so the thing you tune in the
// editor is drawn by exactly the code that draws it on the sheet.

import { useEffect, useRef, useState } from 'react'
import { useAnimationFrames } from './useAnimationFrames'
import { usePrefersReducedMotion } from './usePrefersReducedMotion'
import { renderFrame } from '../lib/canvasRenderer'
import { createPainter, stepsBy, type Painter } from '../lib/backgrounds'
import { FONT_FAMILIES, type AnimationConfig } from '../lib/types'

export function useBannerCanvas(config: AnimationConfig) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const backgroundRef = useRef<Painter | null>(null)
  // How many times the painter has been stepped, so the background can be
  // advanced against the clock rather than once per rendered frame. Stepping
  // per frame would make the preview's frame rate a second speed control, and
  // the preview would then disagree with an export written at a different one.
  const steppedRef = useRef(0)
  const { frameState, isPlaying, play, pause, durationMs } = useAnimationFrames(config)
  // The CSS rule stops transitions and keyframes; this is the half it cannot
  // reach. A matrix rain or a Life board is stepped by this hook, so under the
  // preference the painter is pinned to its first frame even if somebody
  // presses play. The text may still animate on request; the field does not.
  const reducedMotion = usePrefersReducedMotion()

  // `font-display: swap` is a CSS rule and canvas does not read it: a frame
  // drawn before the face has loaded is drawn in the fallback and stays that
  // way until the next frame. Asking for the face explicitly (the canvas font
  // string does not trigger a fetch on its own) and bumping this epoch when it
  // arrives forces one redraw in the right font. The animation itself is
  // untouched -- same frames, same timing, better type.
  const [fontEpoch, setFontEpoch] = useState(0)
  const { family, bold, size } = config.font
  useEffect(() => {
    if (typeof document === 'undefined' || !document.fonts) return
    let cancelled = false
    void document.fonts
      .load(`${bold ? 700 : 400} ${size}px ${FONT_FAMILIES[family]}`)
      .then(() => {
        if (!cancelled) setFontEpoch((epoch) => epoch + 1)
      })
      .catch(() => {
        // A font that cannot load is what the fallback is for.
      })
    return () => {
      cancelled = true
    }
  }, [family, bold, size])

  const { background } = config
  const { width, height } = background

  // Rebuilt whenever any background option changes, not just the style: the
  // particle count and the Life grid are fixed at construction, so dragging
  // DENSITY has to start a new painter to be visible at all.
  useEffect(() => {
    backgroundRef.current = createPainter(background)
    steppedRef.current = 0
  }, [background])

  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d')
    if (!ctx) return

    // The renderer leaves shadow and composite state behind, so reset before
    // every frame rather than trusting whatever the last draw left set.
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    ctx.shadowBlur = 0

    // `backgroundFrame` is already a wall-clock count, so it survives the text
    // looping back to the start — which is when this runs backwards and the
    // counter has to be pulled back with it rather than skipping a lap.
    const due = reducedMotion ? 0 : stepsBy(frameState.backgroundFrame * 16)
    if (due < steppedRef.current) steppedRef.current = due
    for (; steppedRef.current < due; steppedRef.current++) backgroundRef.current?.step()

    renderFrame(ctx, frameState, backgroundRef.current, {
      width,
      height,
      font: config.font,
      accent: background.colors[0],
    })
  }, [config, frameState, background, width, height, reducedMotion, fontEpoch])

  return { canvasRef, isPlaying, play, pause, durationMs, width, height }
}
