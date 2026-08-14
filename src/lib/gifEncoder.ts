// Exporting a banner is the one slow thing this app does: every frame is drawn
// to an offscreen canvas, quantised by gif.js in a worker, then handed to
// gifsicle. Rendering dominates, and it has to happen before anything can be
// measured — which is what shapes the budget below.

import GIF from 'gif.js'
import { generateAnimationSteps, calculateDurationMs, interpolateFrameAtTime } from './animationEngine'
import { renderFrame, createOffscreenCanvas } from './canvasRenderer'
import { createPainter, stepsBy } from './backgrounds'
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
 * Lossless first, and it usually wins outright now that the file is written
 * against one palette — `--lossy` is what smears flat colour into noise, so
 * reaching for it before the palette has even been narrowed spent quality on
 * nothing. Colours come down first because halving a palette a banner never
 * filled is free, and only then does lossy come in.
 *
 * Each rung is a gifsicle run over the *same* encoded file. Re-rendering to
 * drop frames would cost as much as the whole export again, so frame rate is
 * settled up front by `budgetFps` and never revisited.
 */
const BUDGET_LADDER: readonly CompressionSettings[] = [
  { enabled: true, lossy: 0, optimizationLevel: 3, colors: 256 },
  { enabled: true, lossy: 0, optimizationLevel: 3, colors: 128 },
  { enabled: true, lossy: 0, optimizationLevel: 3, colors: 64 },
  { enabled: true, lossy: 30, optimizationLevel: 3, colors: 64 },
  // A banner that misses the rung above by a hair used to land here, on 32
  // colours at lossy 80 — the harshest pass there is, for want of a few KB.
  // This is the step that catches it.
  { enabled: true, lossy: 55, optimizationLevel: 3, colors: 64 },
  { enabled: true, lossy: 80, optimizationLevel: 3, colors: 32 },
]

/** The most a palette cut alone has been measured to win. See the ladder walk. */
const COLOUR_CEILING = 1.4

/** Where the ladder stops trading colour and starts trading fidelity. */
const FIRST_LOSSY_RUNG = BUDGET_LADDER.findIndex((rung) => rung.lossy > 0)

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

const WORKER_SCRIPT = '/gif.worker.js'

/**
 * When in the animation to build the colour table from.
 *
 * Text length stands in for colour variety: the banner's palette is the
 * background plus the type, and the frame with the most characters on it is
 * the one carrying the most of the type — its glyphs, their antialiasing and
 * the glow around them. Everything else on any frame (the backdrop, the
 * cursor's accent) is on that one too.
 */
export function paletteFrameAt(
  steps: ReturnType<typeof generateAnimationSteps>,
  totalFrames: number,
  fps: number,
): number {
  let at = 0
  let longest = -1

  for (let frame = 0; frame < totalFrames; frame++) {
    const timeMs = (frame / fps) * 1000
    const { text } = interpolateFrameAtTime(steps, timeMs)
    if (text.length > longest) {
      longest = text.length
      at = timeMs
    }
  }

  return at
}

/**
 * Quantises one frame on its own and hands back the colour table it produced.
 *
 * gif.js will happily write a single global palette — `globalPalette: true` —
 * but it builds it from whichever frame it encodes *first*, and frame zero of
 * a typing animation is a background with nothing typed on it yet. White text
 * quantised against that palette came out `#d6cbe3`. Handing it a table built
 * from a representative frame instead costs one extra frame's encoding and
 * gets the colours back.
 */
async function harvestPalette(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): Promise<number[] | true> {
  const probe = new GIF({
    workers: 1,
    // NeuQuant's sample factor, and the one place in the export where it is
    // worth paying for: this runs on a single frame and the table it produces
    // is what every other frame is then matched against, so a coarse sample
    // here is an error repeated across the whole file. 1 is exhaustive.
    quality: 1,
    globalPalette: true,
    width,
    height,
    workerScript: WORKER_SCRIPT,
  })

  probe.addFrame(ctx, { copy: true })

  await new Promise<void>((resolve, reject) => {
    probe.on('finished', () => resolve())
    probe.on('error', reject)
    probe.render()
  })

  const palette = probe.options.globalPalette
  // `true` still means "work it out from the first frame", which is the old
  // behaviour and the right thing to fall back to if this ever stops working.
  return Array.isArray(palette) ? palette : true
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

  // Initialize background state
  const background = createPainter(config.background)

  const draw = (timeMs: number) =>
    renderFrame(ctx, interpolateFrameAtTime(steps, timeMs), background, {
      width,
      height,
      font: config.font,
      accent: colors[0],
    })

  // Build the colour table before anything is encoded against it. The painter
  // is reused rather than rebuilt because `paint` does not mutate it, and a
  // fresh one would seed a different board or field — the probe has to see the
  // background the real frames will be drawn on.
  onProgress?.({ phase: 'rendering', progress: 0 })
  draw(paletteFrameAt(steps, totalFrames, fps))
  const globalPalette = await harvestPalette(ctx, width, height)

  // Initialize GIF encoder
  const gif = new GIF({
    // Quantising is per-frame and embarrassingly parallel, and it is most of
    // the wall clock on an export. Two workers left six cores idle on a
    // machine that had eight.
    workers: Math.max(2, Math.min(8, navigator.hardwareConcurrency || 4)),
    quality: 10, // Fixed quality - compression handles the rest
    /**
     * One colour table for the whole file, and the single biggest thing
     * standing between this app and a banner measured in kilobytes.
     *
     * gif.js otherwise runs NeuQuant per frame, and NeuQuant samples: two
     * frames whose pixels are *identical* still come out mapped to slightly
     * different colours. gifsicle's `-O3` shrinks a frame to the rectangle
     * that changed since the last one, and under per-frame palettes nothing
     * ever counts as unchanged — so every frame stayed a full 600×200
     * keyframe no matter how still the picture was. With one palette, a banner
     * with a still background collapses to the strip of text that is actually
     * being typed: measured at 1460 KB before and 176 KB after, losslessly.
     */
    globalPalette,
    width,
    height,
    workerScript: WORKER_SCRIPT,
  })

  // Progress distribution:
  // - Rendering: 0-35%
  // - Encoding: 35-60%
  // - Compressing: 60-95%
  // - Complete: 100%

  // Render phase (0-35%)
  //
  // The background is advanced against the clock rather than once per frame, so
  // that a 5fps file and a 20fps file show the same motion at the same speed —
  // only more or less finely sampled. Stepping once per frame instead made the
  // frame rate a second, hidden speed control, and a low one played every style
  // in slow motion.
  let stepped = 0

  for (let frame = 0; frame < totalFrames; frame++) {
    // Calculate time in animation for this frame
    const timeMs = (frame / fps) * 1000

    const due = stepsBy(timeMs)
    for (; stepped < due; stepped++) background.step()

    draw(timeMs)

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
    // gifsicle run over the encoded file, so stopping early is the whole point
    // — and so is not starting rungs that cannot land.
    let last: { blob: Blob; settings: CompressionSettings } | null = null
    let index = 0

    while (index < BUDGET_LADDER.length) {
      const settings = BUDGET_LADDER[index]
      const result = await compress(settings, 60 + Math.round((index / BUDGET_LADDER.length) * 35))
      last = { blob: result.blob, settings }
      if (result.compressedSize <= budget) return done(result.blob, settings, true)

      // Narrowing the palette on its own was measured at about 1.35x at the
      // very best (256 → 64 colours on a moving background took 5883KB to
      // 4495KB). So when the gap is wider than that, every remaining lossless
      // rung is a gifsicle pass over a multi-megabyte file that is guaranteed
      // to miss — which is most of the wait on an export that ends up lossy.
      const hopeless = result.compressedSize > budget * COLOUR_CEILING
      index = hopeless ? Math.max(index + 1, FIRST_LOSSY_RUNG) : index + 1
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
