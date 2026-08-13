// The v1 GIF generator's form, revived as the banner editor.
//
// Split in two on purpose. The default view is the three knobs worth playing
// with — the background style, its colour, and the text colour — because that
// is the whole of what most people want to decide before moving on. Everything
// else the v1 form put on one wall (the words, the typeface, which socials to
// include) is behind ADVANCED, still one click away.
//
// What is in neither is the GIF export block — fps, playback speed, lossy
// compression, colour reduction. Those settings only mean something when a .gif
// file is being written, and nothing writes one yet (banner_url is still null
// everywhere). They stay in the stored config, untouched by this form, so they
// come back the moment export lands.
//
// The socials are read-only here. They are the identity's comms, synced on
// every identity edit; this form only decides which of them the banner types.

import { useState } from 'react'
import { ChevronDown, Pause, Play } from 'lucide-react'
import { useBannerCanvas } from '../../hooks/useBannerCanvas'
import {
  COLOR_PRESETS,
  type AnimationConfig,
  type BackgroundType,
  type FontConfig,
} from '../../lib/types'
import { commIcon } from '../../lib/sheet/view'
import { Icon } from '../sheet/ui'
import {
  createUpdateBackground,
  createUpdateConfig,
  createUpdateFont,
} from '../form-sections/types'
import { Brackets } from '../sheet/ui'
import { Choice, ColorField, Field, Slider, TextInput, Toggle } from './controls'

const BACKGROUNDS: readonly { value: BackgroundType; label: string }[] = [
  { value: 'particle', label: 'PARTICLES' },
  { value: 'matrix', label: 'MATRIX' },
  { value: 'gameoflife', label: 'LIFE' },
  { value: 'plain', label: 'PLAIN' },
]

const FONTS: readonly { value: FontConfig['family']; label: string }[] = [
  { value: 'mono', label: 'MONO' },
  { value: 'sans', label: 'SANS' },
  { value: 'serif', label: 'SERIF' },
]

export function BannerForm({
  config,
  onChange,
}: {
  config: AnimationConfig
  onChange: (config: AnimationConfig) => void
}) {
  const [advanced, setAdvanced] = useState(false)

  const updateConfig = createUpdateConfig(config, onChange)
  const updateFont = createUpdateFont(config, onChange)
  const updateBackground = createUpdateBackground(config, onChange)

  const toggleSocial = (type: string) =>
    updateConfig(
      'socials',
      config.socials.map((social) =>
        social.type === type ? { ...social, enabled: !social.enabled } : social,
      ),
    )

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <BannerPreview config={config} />

      <div className="space-y-5">
        <fieldset className="space-y-3">
          <Legend>LOOK</Legend>
          <Field label="STYLE">
            <Choice
              options={BACKGROUNDS}
              value={config.background.type}
              onChange={(value) => updateBackground('type', value)}
              columns={4}
            />
          </Field>
          <Field label="BACKGROUND">
            <ColorField
              value={config.background.color}
              onChange={(value) => updateBackground('color', value)}
              presets={COLOR_PRESETS}
            />
          </Field>
          <Field label="TEXT">
            <ColorField
              value={config.font.color}
              onChange={(value) => updateFont('color', value)}
              presets={COLOR_PRESETS}
            />
          </Field>
        </fieldset>

        <button
          type="button"
          onClick={() => setAdvanced(!advanced)}
          aria-expanded={advanced}
          className="cut-sm flex w-full items-center gap-1.5 border border-white/10 bg-black/30 px-2.5 py-2 font-display text-[10px] tracking-[0.24em] text-white/45 transition hover:text-white/75"
        >
          <ChevronDown
            className={`h-3 w-3 transition-transform ${advanced ? 'rotate-180' : ''}`}
          />
          ADVANCED
        </button>

        {advanced && (
          <>
            <fieldset className="space-y-3">
              <Legend>WORDS</Legend>
              <Field label="INTRO">
                <TextInput
                  value={config.introText}
                  onChange={(value) => updateConfig('introText', value)}
                  placeholder="Hey there! I am"
                  maxLength={60}
                />
              </Field>
              <Field label="NAME">
                <TextInput
                  value={config.name}
                  onChange={(value) => updateConfig('name', value)}
                  placeholder="Niraj Kamdar"
                  maxLength={60}
                />
              </Field>
              <p className="font-data text-[10px] leading-relaxed text-white/35">
                The role line is your identity's title, so it is edited there.
              </p>
            </fieldset>

            <fieldset className="space-y-3">
              <Legend>TYPE</Legend>
              <Field label="FAMILY">
                <Choice
                  options={FONTS}
                  value={config.font.family}
                  onChange={(value) => updateFont('family', value)}
                  columns={3}
                />
              </Field>
              <Field label="WEIGHT">
                <div className="flex gap-1.5">
                  <Toggle
                    label="BOLD"
                    active={config.font.bold}
                    onClick={() => updateFont('bold', !config.font.bold)}
                  />
                  <Toggle
                    label="ITALIC"
                    active={config.font.italic}
                    onClick={() => updateFont('italic', !config.font.italic)}
                  />
                </div>
              </Field>
              <Field label="SIZE">
                <Slider
                  value={config.font.size}
                  onChange={(value) => updateFont('size', value)}
                  min={16}
                  max={32}
                  suffix="px"
                />
              </Field>
            </fieldset>

            <fieldset className="space-y-3">
              <Legend>SOCIALS</Legend>
              <p className="font-data text-[10px] leading-relaxed text-white/35">
                Your comms, typed out with their mark. Switch one off to keep it
                off the banner without removing it from your sheet.
              </p>

              {config.socials.length === 0 && (
                <p className="font-data text-[10px] text-white/30">
                  No comms filled in yet. Add one on the identity step.
                </p>
              )}

              <div className="space-y-1.5">
                {config.socials.map((social) => (
                  <button
                    key={social.type}
                    type="button"
                    onClick={() => toggleSocial(social.type)}
                    aria-pressed={social.enabled}
                    className={`cut-sm flex w-full items-center gap-2 border px-2.5 py-2 text-left transition ${
                      social.enabled
                        ? 'border-aqua-500/30 bg-aqua-500/5'
                        : 'border-white/10 bg-black/30 opacity-55'
                    }`}
                  >
                    <Icon
                      name={commIcon({ label: social.type })}
                      className={`h-3.5 w-3.5 shrink-0 ${
                        social.enabled ? 'text-aqua-500' : 'text-white/35'
                      }`}
                    />
                    <span className="truncate font-data text-[11px] text-white/70">
                      {social.handle}
                    </span>
                    <span className="flex-1" />
                    <span className="shrink-0 font-display text-[9px] tracking-[0.18em] text-white/35">
                      {social.enabled ? 'ON' : 'OFF'}
                    </span>
                  </button>
                ))}
              </div>
            </fieldset>
          </>
        )}
      </div>
    </div>
  )
}

function Legend({ children }: { children: string }) {
  return (
    <legend className="mb-2 w-full border-b border-white/10 pb-1.5 font-display text-[10px] tracking-[0.28em] text-white/40">
      {children}
    </legend>
  )
}

/** The same canvas the sheet draws, so what you tune is what ships. */
function BannerPreview({ config }: { config: AnimationConfig }) {
  const { canvasRef, isPlaying, play, pause, durationMs, width, height } =
    useBannerCanvas(config)

  return (
    <div className="lg:sticky lg:top-6 lg:self-start">
      <div className="mb-2 flex items-center justify-between font-display text-[10px] tracking-[0.2em] text-white/40">
        <span>PREVIEW</span>
        <span className="font-data tracking-normal">
          {width}×{height} · {(durationMs / 1000).toFixed(1)}s
        </span>
      </div>

      <div
        className="cut-sm well relative w-full p-2"
        style={{ '--accent': config.background.color } as React.CSSProperties}
      >
        <Brackets accent="lavender" />
        <canvas
          ref={canvasRef}
          width={width}
          height={height}
          className="w-full"
          style={{ aspectRatio: `${width}/${height}` }}
        />
      </div>

      <button
        type="button"
        onClick={isPlaying ? pause : play}
        className="cut-sm slab mt-2 flex items-center gap-1.5 px-3 py-1.5 font-display text-[10px] tracking-[0.2em] text-white/65 transition hover:text-white"
      >
        {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
        {isPlaying ? 'PAUSE' : 'PLAY'}
      </button>
    </div>
  )
}
