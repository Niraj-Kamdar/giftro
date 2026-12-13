// The export control, under the preview it exports.
//
// Two paths, and the quick one is the default: press EXPORT GIF and the encoder
// works out the settings that fit the size. Everything that shapes the *file*
// rather than the banner — the size to hit, and the dials to hit it by hand —
// is behind ADVANCED here, next to the button, rather than in the options
// column. Those settings are answers to "will this fit in a README", which is a
// question you ask at the moment you export, not while you are picking colours.
//
// Everything else about this is shaped by the encoder being slow and heavy.
// gif.js and gifsicle-wasm are megabytes that only matter to someone who
// presses the button, so they are behind a dynamic import rather than in the
// editor's bundle — which is also why the progress readout is worth having.

import { useState, type ReactNode } from 'react'
import { ChevronDown, Download, Loader2 } from '../icons'
import type { EncoderProgress, GifResult } from '../../lib/gifEncoder'
import { BUDGET_CHOICES, type AnimationConfig } from '../../lib/types'
import { Choice, Field, SecondaryButton, Slider } from './controls'
import { createUpdateCompression, createUpdateGif } from './updaters'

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
  onChange,
  leading,
}: {
  config: AnimationConfig
  onChange: (config: AnimationConfig) => void
  /** Play/pause, so the two things you do to a preview share a row. */
  leading?: ReactNode
}) {
  const [advanced, setAdvanced] = useState(false)
  const [progress, setProgress] = useState<EncoderProgress | null>(null)
  const [result, setResult] = useState<GifResult | null>(null)
  const [error, setError] = useState('')

  const updateGif = createUpdateGif(config, onChange)
  const updateCompression = createUpdateCompression(config, onChange)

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
        <button
          type="button"
          onClick={() => setAdvanced(!advanced)}
          aria-expanded={advanced}
          className="cut-sm slab flex items-center gap-1.5 px-3 py-2 font-display text-[10px] tracking-[0.2em] text-white/55 transition hover:text-white/75"
        >
          <ChevronDown className={`h-3 w-3 transition-transform ${advanced ? 'rotate-180' : ''}`} />
          ADVANCED
        </button>
      </div>

      {advanced && (
        <fieldset className="cut-sm space-y-3 border border-white/10 bg-black/30 p-3">
          <Field label="SIZE">
            <Choice
              options={BUDGET_CHOICES.map(({ label, value }) => ({ label, value }))}
              // 0 stands in for "no budget" so the control can stay a set of
              // numbers; null is not a value a radio group can carry.
              value={config.gif.budget ?? 0}
              onChange={(value) => updateGif('budget', value === 0 ? null : value)}
              columns={3}
            />
          </Field>

          {config.gif.budget !== null ? (
            <>
              <p className="font-data text-[10px] leading-relaxed text-white/55">
                Frames are drawn at {Math.min(config.gif.fps, 10)} fps and colours
                come down until the file fits. Export reports what it landed on.
              </p>
              {config.background.speed > 0 && (
                <p className="font-data text-[10px] leading-relaxed text-white/55">
                  A moving background is most of the size: every frame differs
                  everywhere, so none of it can be shared with the one before.
                  SPEED 0 holds it still and typically exports a tenth as large,
                  with the colours untouched.
                </p>
              )}
            </>
          ) : (
            <>
              <p className="font-data text-[10px] leading-relaxed text-white/55">
                Nothing is capped. These go into the file exactly as set.
              </p>
              <Field label="FPS" hint="smoothness, and most of the size">
                <Slider
                  value={config.gif.fps}
                  onChange={(value) => updateGif('fps', value)}
                  min={4}
                  max={20}
                />
              </Field>
              <Field label="LOSSY" hint="0 is lossless">
                <Slider
                  value={config.gif.compression.lossy}
                  onChange={(value) => updateCompression('lossy', value)}
                  min={0}
                  max={200}
                />
              </Field>
              <Field label="COLOURS">
                <Slider
                  value={config.gif.compression.colors ?? 256}
                  onChange={(value) => updateCompression('colors', value)}
                  min={2}
                  max={256}
                />
              </Field>
              <Field label="OPTIMISE" hint="gifsicle -O, slower is smaller">
                <Choice
                  options={[
                    { value: 1 as const, label: '1' },
                    { value: 2 as const, label: '2' },
                    { value: 3 as const, label: '3' },
                  ]}
                  value={config.gif.compression.optimizationLevel}
                  onChange={(value) => updateCompression('optimizationLevel', value)}
                  columns={3}
                />
              </Field>
            </>
          )}
        </fieldset>
      )}

      {running && (
        <div className="space-y-1">
          <div className="h-0.5 w-full bg-white/10">
            <div
              className="h-full bg-aqua-500 transition-[width] duration-150"
              style={{ width: `${progress.progress}%` }}
            />
          </div>
          {progress.totalFrames !== undefined && (
            <p className="font-data text-[10px] text-white/55">
              frame {progress.currentFrame} of {progress.totalFrames}
            </p>
          )}
        </div>
      )}

      {error && <p className="font-data text-[10px] text-pink-500">{error}</p>}

      {result && !running && (
        <p className="font-data text-[10px] leading-relaxed text-white/55">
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
