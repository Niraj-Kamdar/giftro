import { useRef, useCallback } from 'react'
import { renderFrame, type RenderOptions } from '../lib/canvasRenderer'
import { createPainter } from '../lib/backgrounds'
import { type BackgroundConfig, type FrameState } from '../lib/types'

export function useCanvasRenderer(options: RenderOptions & { background: BackgroundConfig }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const backgroundRef = useRef(createPainter(options.background))

  const render = useCallback(
    (frameState: FrameState) => {
      const canvas = canvasRef.current
      if (!canvas) return

      const ctx = canvas.getContext('2d')
      if (!ctx) return

      // Update background state
      backgroundRef.current.step()

      // Render the frame
      renderFrame(ctx, frameState, backgroundRef.current, {
        width: options.width,
        height: options.height,
        font: options.font,
        accent: options.accent,
      })
    },
    [options.width, options.height, options.font, options.accent]
  )

  const resetBackground = useCallback(() => {
    backgroundRef.current = createPainter(options.background)
  }, [options.background])

  const setCanvasRef = useCallback((canvas: HTMLCanvasElement | null) => {
    canvasRef.current = canvas
  }, [])

  const getCanvas = useCallback(() => canvasRef.current, [])

  const getContext = useCallback(() => {
    const canvas = canvasRef.current
    return canvas?.getContext('2d') ?? null
  }, [])

  return {
    canvasRef: setCanvasRef,
    render,
    resetBackground,
    getCanvas,
    getContext,
  }
}
