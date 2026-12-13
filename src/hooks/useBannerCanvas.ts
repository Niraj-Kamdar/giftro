// Drives a canvas from an AnimationConfig. Shared by the banner panel on a
// sheet and the live preview in the banner editor, so the thing you tune in the
// editor is drawn by exactly the code that draws it on the sheet.

import { useEffect, useRef, useState } from 'react'
import { useAnimationFrames } from './useAnimationFrames'
import { usePrefersReducedMotion } from './usePrefersReducedMotion'
import { renderFrame } from '../lib/canvasRenderer'
import { createPainter, stepsBy, type Painter } from '../lib/backgrounds'
import { FONT_FAMILIES, type AnimationConfig } from '../lib/types'

/**
 * How many device pixels per CSS pixel the banner is allowed to draw.
 *
 * The canvas keeps its logical coordinate system (the configured banner size)
 * and the backing store is sized from the element's CSS box, so on a phone the
 * old fixed 800×200 backing was often already more pixels than the screen
 * showed. Two is where the extra detail stops being visible on a 3x display
 * while the cost keeps growing quadratically: a 3x backing is 9/4 of a 2x one
 * for a difference nobody can see at 200px tall.
 */
export const MAX_CANVAS_DPR = 2

/** Backing-store size for a CSS box, with the device ratio capped. */
export function canvasBackingSize(
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio: number,
): { width: number; height: number; ratio: number } {
  const ratio = Math.min(Math.max(devicePixelRatio || 1, 1), MAX_CANVAS_DPR)
  return {
    width: Math.max(1, Math.round(cssWidth * ratio)),
    height: Math.max(1, Math.round(cssHeight * ratio)),
    ratio,
  }
}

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

  // The element's drawn size, not the banner's logical size, is what decides
  // how many device pixels are worth having. Watching the box rather than
  // reading `window.innerWidth` keeps the editor's narrow preview column and
  // the sheet's wide panel honest separately, and survives a rotation.
  const [fitEpoch, setFitEpoch] = useState(0)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || typeof ResizeObserver === 'undefined') return

    const fit = () => {
      const rect = canvas.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return
      const { width: backingWidth, height: backingHeight } = canvasBackingSize(
        rect.width,
        rect.height,
        window.devicePixelRatio,
      )
      if (canvas.width === backingWidth && canvas.height === backingHeight) return
      canvas.width = backingWidth
      canvas.height = backingHeight
      // One redraw in the new resolution. The animation loop would get there
      // on its own while playing, but a paused preview would stay blurry.
      setFitEpoch((epoch) => epoch + 1)
    }

    const observer = new ResizeObserver(fit)
    observer.observe(canvas)
    fit()
    return () => observer.disconnect()
  }, [])

  // Rebuilt whenever any background option changes, not just the style: the
  // particle count and the Life grid are fixed at construction, so dragging
  // DENSITY has to start a new painter to be visible at all.
  useEffect(() => {
    backgroundRef.current = createPainter(background)
    steppedRef.current = 0
  }, [background])

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    // The renderer draws in the banner's logical coordinates (width × height)
    // whatever the backing store ended up being, so the only thing a high-DPR
    // screen changes is sharpness. Nothing in the animation reads this scale.
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)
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
  }, [config, frameState, background, width, height, reducedMotion, fontEpoch, fitEpoch])

  return { canvasRef, isPlaying, play, pause, durationMs, width, height }
}
