// The v1 GIF generator's form, revived as the banner editor.
//
// Every knob the v1 form exposed for the *animation* is here, driven by the
// same update helpers it used. What is not here is the GIF export block — fps,
// playback speed, lossy compression, colour reduction. Those settings only
// mean something when a .gif file is being written, and nothing writes one
// yet (banner_url is still null everywhere). They stay in the stored config,
// untouched by this form, so they come back the moment export lands.

import { Pause, Play } from 'lucide-react'
import { useBannerCanvas } from '../../hooks/useBannerCanvas'
import {
  COLOR_PRESETS,
  SOCIAL_CONFIG,
  type AnimationConfig,
  type BackgroundType,
  type FontConfig,
  type SocialType,
} from '../../lib/types'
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

const SOCIAL_TYPES = Object.keys(SOCIAL_CONFIG) as SocialType[]

export function BannerForm({
  config,
  onChange,
}: {
  config: AnimationConfig
  onChange: (config: AnimationConfig) => void
}) {
  const updateConfig = createUpdateConfig(config, onChange)
  const updateFont = createUpdateFont(config, onChange)
  const updateBackground = createUpdateBackground(config, onChange)

  const setSocial = (type: SocialType, handle: string) => {
    const rest = config.socials.filter((social) => social.type !== type)
    const next = handle.trim()
      ? [...rest, { type, handle: handle.trim(), enabled: true }]
      : rest
    // Keep a stable order so the banner does not reshuffle as you type.
    updateConfig(
      'socials',
      next.sort((a, b) => SOCIAL_TYPES.indexOf(a.type) - SOCIAL_TYPES.indexOf(b.type)),
    )
  }

  const handleFor = (type: SocialType) =>
    config.socials.find((social) => social.type === type)?.handle ?? ''

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <BannerPreview config={config} />

      <div className="space-y-5">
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
          <Field label="ROLE">
            <TextInput
              value={config.role}
              onChange={(value) => updateConfig('role', value)}
              placeholder="Software Engineer"
              maxLength={60}
            />
          </Field>
        </fieldset>

        <fieldset className="space-y-3">
          <Legend>BACKGROUND</Legend>
          <Field label="STYLE">
            <Choice
              options={BACKGROUNDS}
              value={config.background.type}
              onChange={(value) => updateBackground('type', value)}
              columns={4}
            />
          </Field>
          <Field label="COLOUR">
            <ColorField
              value={config.background.color}
              onChange={(value) => updateBackground('color', value)}
              presets={COLOR_PRESETS}
            />
          </Field>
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
          <Field label="COLOUR">
            <ColorField
              value={config.font.color}
              onChange={(value) => updateFont('color', value)}
              presets={COLOR_PRESETS}
            />
          </Field>
        </fieldset>

        <fieldset className="space-y-3">
          <Legend>SOCIALS</Legend>
          <p className="font-data text-[10px] leading-relaxed text-white/35">
            Typed out by the banner itself. Leave blank to skip — the comms rail on
            your sheet is a separate list.
          </p>
          {SOCIAL_TYPES.map((type) => (
            <Field key={type} label={SOCIAL_CONFIG[type].label.toUpperCase()}>
              <div className="flex items-center gap-2">
                {SOCIAL_CONFIG[type].prefix && (
                  <span className="shrink-0 font-data text-[11px] text-white/30">
                    {SOCIAL_CONFIG[type].prefix}
                  </span>
                )}
                <TextInput
                  value={handleFor(type)}
                  onChange={(value) => setSocial(type, value)}
                  placeholder="handle"
                  maxLength={60}
                />
                {SOCIAL_CONFIG[type].suffix && (
                  <span className="shrink-0 font-data text-[11px] text-white/30">
                    {SOCIAL_CONFIG[type].suffix}
                  </span>
                )}
              </div>
            </Field>
          ))}
        </fieldset>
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
