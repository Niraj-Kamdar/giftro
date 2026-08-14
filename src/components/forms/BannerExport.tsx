// The export button, under the preview it exports.
//
// Everything about this is shaped by the encoder being slow and heavy. gif.js
// and gifsicle-wasm are megabytes that only matter to someone who presses the
// button, so they are behind a dynamic import rather than in the editor's
// bundle — which is also why the progress readout is worth having at all.

import { useState, type ReactNode } from 'react'
import { Download, Loader2 } from '../icons'
import type { EncoderProgress, GifResult } from '../../lib/gifEncoder'
import type { AnimationConfig } from '../../lib/types'
import { SecondaryButton } from './controls'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

const PHASE_LABEL: Record<EncoderProgress['phase'], string> = {
  rendering: 'DRAWING FRAMES',
  encoding: 'ENCODING',
  compressing: 'COMPRESSING',
  complete: 'DONE',
}

/**
 * Whether the export is worth blaming on the background rather than on the
 * banner: it cost quality or missed the budget, and the background is moving.
 */
function needsMotionHint(result: GifResult, config: AnimationConfig): boolean {
  if (config.background.speed <= 0) return false
  return !result.withinBudget || (result.settings !== null && result.settings.lossy > 0)
}

/** `Niraj Kamdar` → `niraj-kamdar-banner.gif`, so a download folder stays legible. */
function filename(config: AnimationConfig): string {
  const stem = config.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  return `${stem || 'giftro'}-banner.gif`
}

export function BannerExport({
  config,
  leading,
}: {
  config: AnimationConfig
  /** Play/pause, so the two things you do to a preview share a row. */
  leading?: ReactNode
}) {
  const [progress, setProgress] = useState<EncoderProgress | null>(null)
  const [result, setResult] = useState<GifResult | null>(null)
  const [error, setError] = useState('')

  const running = progress !== null && progress.phase !== 'complete'

  const exportGif = async () => {
    if (running) return

    setResult(null)
    setError('')
    setProgress({ phase: 'rendering', progress: 0 })

    try {
      const { generateGif, downloadBlob } = await import('../../lib/gifEncoder')
      const gif = await generateGif(config, { onProgress: setProgress })

      setResult(gif)
      downloadBlob(gif.blob, filename(config))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Export failed')
    } finally {
      setProgress(null)
    }
  }

  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {leading}
        <SecondaryButton onClick={exportGif} disabled={running}>
          {running ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> {PHASE_LABEL[progress.phase]}
            </>
          ) : (
            <>
              <Download className="h-3.5 w-3.5" /> EXPORT GIF
            </>
          )}
        </SecondaryButton>
      </div>

      {running && (
        <div className="space-y-1">
          <div className="h-0.5 w-full bg-white/10">
            <div
              className="h-full bg-aqua-500 transition-[width] duration-150"
              style={{ width: `${progress.progress}%` }}
            />
          </div>
          {progress.totalFrames !== undefined && (
            <p className="font-data text-[10px] text-white/35">
              frame {progress.currentFrame} of {progress.totalFrames}
            </p>
          )}
        </div>
      )}

      {error && <p className="font-data text-[10px] text-pink-500">{error}</p>}

      {result && !running && (
        <p className="font-data text-[10px] leading-relaxed text-white/45">
          <span className={result.withinBudget ? 'text-aqua-500' : 'text-pink-500'}>
            {formatBytes(result.compressedSize)}
          </span>{' '}
          · {result.fps} fps
          {result.settings?.colors && ` · ${result.settings.colors} colours`}
          {result.settings?.lossy ? ` · lossy ${result.settings.lossy}` : ''}
          {/*
            Quality was only ever spent when the ladder had to walk past
            lossless, and a moving background is nearly always why. Saying so
            here is the difference between a number and something to do about
            it.
          */}
          {needsMotionHint(result, config) && (
            <>
              <br />
              {result.withinBudget
                ? 'Colour was spent to fit. '
                : 'Over budget even at the smallest setting. '}
              The background is moving, which is most of the size — hold it still
              with SPEED 0 under ADVANCED.
            </>
          )}
          {!result.withinBudget && !needsMotionHint(result, config) && (
            <>
              <br />
              Over budget even at the smallest setting. Shorten the banner or make
              the canvas smaller.
            </>
          )}
        </p>
      )}
    </div>
  )
}
