// Exporting a banner is the one slow thing this app does: every frame is drawn
// to an offscreen canvas, quantised by gif.js in a worker, then handed to
// gifsicle. Rendering dominates, and it has to happen before anything can be
// measured — which is what shapes the budget below.

import GIF from 'gif.js'
import { generateAnimationSteps, calculateDurationMs, interpolateFrameAtTime } from './animationEngine'
import { renderFrame, createOffscreenCanvas } from './canvasRenderer'
import { createPainter } from './backgrounds'
import { compressGif } from './gifCompressor'
import { type AnimationConfig, type CompressionSettings } from './types'

export interface EncoderProgress {
  phase: 'rendering' | 'encoding' | 'compressing' | 'complete'
  progress: number // 0-100
  currentFrame?: number
  totalFrames?: number
  originalSize?: number
  compressedSize?: number
}

export interface GifResult {
  blob: Blob
  originalSize: number
  compressedSize: number
  /** The frame rate the file was actually written at. */
  fps: number
  /** What produced it, which is not what was asked for when a budget was set. */
  settings: CompressionSettings | null
  /** False when even the last rung of the ladder came in over budget. */
  withinBudget: boolean
}

type ProgressCallback = (progress: EncoderProgress) => void

/**
 * Passes tried in order until one comes in under budget.
 *
 * They only get harsher — colours halve and lossy climbs — because each is a
 * gifsicle run over the *same* encoded file. Re-rendering to drop frames would
 * cost as much as the whole export again, so frame rate is settled up front by
 * `budgetFps` and never revisited.
 */
const BUDGET_LADDER: readonly CompressionSettings[] = [
  { enabled: true, lossy: 30, optimizationLevel: 3, colors: 256 },
  { enabled: true, lossy: 60, optimizationLevel: 3, colors: 128 },
  { enabled: true, lossy: 100, optimizationLevel: 3, colors: 64 },
  { enabled: true, lossy: 150, optimizationLevel: 3, colors: 32 },
]

/**
 * The frame rate a budgeted export renders at.
 *
 * Frame count is the one thing gifsicle cannot claw back, so the budget path
 * spends its allowance on colour rather than smoothness — a typing animation
 * reads fine at 10fps and roughly halves the file against 20.
 */
export function budgetFps(fps: number): number {
  return Math.min(fps, 10)
}

export interface ExportOptions {
  onProgress?: ProgressCallback
  /**
   * Overrides `config.gif.budget`. Mostly here so a caller can force the
   * hand-tuned path without mutating the config it is previewing.
   */
  budgetBytes?: number | null
}

export async function generateGif(
  config: AnimationConfig,
  { onProgress, budgetBytes }: ExportOptions = {}
): Promise<GifResult> {
  const budget = budgetBytes === undefined ? config.gif.budget : budgetBytes
  const { width, height, colors } = config.background
  const { playbackSpeed, compression } = config.gif
  // A budget spends its allowance on colour rather than smoothness, so it caps
  // the frame rate before a single frame is drawn.
  const fps = budget === null ? config.gif.fps : budgetFps(config.gif.fps)

  // Generate animation data
  const steps = generateAnimationSteps(config)
  const durationMs = calculateDurationMs(steps)

  // FPS determines frame count (quality/smoothness)
  const totalFrames = Math.ceil((durationMs / 1000) * fps)

  // Playback speed scales frame delays
  // At 1x: delay = 1000/fps (normal)
  // At 2x: delay = 500/fps (twice as fast)
  // At 0.5x: delay = 2000/fps (half speed)
  const baseDelay = 1000 / fps
  const frameDelay = Math.round(baseDelay / playbackSpeed)

  // Create offscreen canvas
  const { ctx } = createOffscreenCanvas(width, height)

  // Initialize GIF encoder
  const gif = new GIF({
    workers: 2,
    quality: 10, // Fixed quality - compression handles the rest
    width,
    height,
    workerScript: '/gif.worker.js',
  })

  // Initialize background state
  const background = createPainter(config.background)

  // Progress distribution:
  // - Rendering: 0-35%
  // - Encoding: 35-60%
  // - Compressing: 60-95%
  // - Complete: 100%

  // Render phase (0-35%)
  for (let frame = 0; frame < totalFrames; frame++) {
    // Calculate time in animation for this frame
    const timeMs = (frame / fps) * 1000

    // Update background
    background.step()

    // Get frame state at this time
    const frameState = interpolateFrameAtTime(steps, timeMs)

    // Render frame
    renderFrame(ctx, frameState, background, {
      width,
      height,
      font: config.font,
      accent: colors[0],
    })

    // Add frame to GIF with playback-speed-adjusted delay
    gif.addFrame(ctx, { copy: true, delay: frameDelay })

    // Report progress (0-35%)
    onProgress?.({
      phase: 'rendering',
      progress: Math.round((frame / totalFrames) * 35),
      currentFrame: frame + 1,
      totalFrames,
    })
  }

  // Encoding phase (35-60%)
  const rawBlob = await new Promise<Blob>((resolve, reject) => {
    gif.on('progress', (p) => {
      onProgress?.({
        phase: 'encoding',
        progress: 35 + Math.round(p * 25), // 35-60%
      })
    })

    gif.on('finished', (blob) => {
      resolve(blob)
    })

    gif.on('error', (error) => {
      reject(error)
    })

    gif.render()
  })

  // Compression phase (60-95%)
  const done = (
    blob: Blob,
    settings: CompressionSettings | null,
    withinBudget: boolean,
  ): GifResult => {
    onProgress?.({
      phase: 'complete',
      progress: 100,
      originalSize: rawBlob.size,
      compressedSize: blob.size,
    })
    return {
      blob,
      originalSize: rawBlob.size,
      compressedSize: blob.size,
      fps,
      settings,
      withinBudget,
    }
  }

  // Compressing at all is what makes a banner small enough to put in a README,
  // but it is also the step most likely to fail — gifsicle runs in wasm. A
  // failure returns the encoded file rather than nothing.
  const compress = async (settings: CompressionSettings, progress: number) => {
    onProgress?.({ phase: 'compressing', progress })
    return compressGif(rawBlob, settings)
  }

  try {
    if (budget === null) {
      if (!compression.enabled) return done(rawBlob, null, true)
      const result = await compress(compression, 60)
      return done(result.blob, compression, result.compressedSize <= rawBlob.size)
    }

    // Walk the ladder, keeping the first pass that fits. Every rung is a fresh
    // gifsicle run over the encoded file, so stopping early is the whole point.
    let last: { blob: Blob; settings: CompressionSettings } | null = null

    for (const [index, settings] of BUDGET_LADDER.entries()) {
      const result = await compress(settings, 60 + Math.round((index / BUDGET_LADDER.length) * 35))
      last = { blob: result.blob, settings }
      if (result.compressedSize <= budget) return done(result.blob, settings, true)
    }

    // Every rung was too big. The smallest one is still the best answer — the
    // caller says so rather than pretending it succeeded.
    return last ? done(last.blob, last.settings, false) : done(rawBlob, null, false)
  } catch (error) {
    console.warn('Compression failed, using uncompressed GIF:', error)
    return done(rawBlob, null, budget === null || rawBlob.size <= budget)
  }
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}
