// The v1 GIF generator's form, revived as the banner editor.
//
// Split in two on purpose. The default view is style and colour — the
// background's palette and the type's — because that is the whole of what most
// people want to play with before moving on. Behind ADVANCED are the three
// knobs every style reads (density, speed, scale), the backdrop, and what the
// banner says: the words, and which socials to include. All of it arrives
// already filled in, from the identity or from a default in the middle of each
// range, so ADVANCED is somewhere to go rather than somewhere to start.
//
// Nothing about the *file* is in this column. Size, frame rate and compression
// sit under the export button instead, where the question they answer — "will
// this fit in a README" — is actually being asked. See BannerExport.
//
// The socials are read-only here. They are the identity's comms, synced on
// every identity edit; this form only decides which of them the banner types.

import { useState, type ReactNode } from 'react'
import { ChevronDown, MarkIcon, Pause, Play } from '../icons'
import { useBannerCanvas } from '../../hooks/useBannerCanvas'
import { COLOR_PRESETS, type AnimationConfig, type FontConfig } from '../../lib/types'
import { applyBannerPreset, BANNER_PRESETS } from '../../lib/bannerPresets'
import { BannerExport, type AssetSaved } from './BannerExport'
import { STYLES, type BackgroundType } from '../../lib/backgrounds'
import { commMark } from '../../lib/comms'
import { createUpdateBackground, createUpdateConfig, createUpdateFont } from './updaters'
import { Brackets } from '../sheet/ui'
import { Choice, ColorField, Field, PaletteField, Slider, TextInput, Toggle } from './controls'

// Read off the registry, so a style added there shows up here without a second
// list to remember. The order is the registry's.
const BACKGROUNDS = (Object.entries(STYLES) as [BackgroundType, { label: string }][]).map(
  ([value, style]) => ({ value, label: style.label }),
)

/** Dark, mid and light, since the backdrop is not an accent colour. */
const BACKDROP_PRESETS = [
  { name: 'Void', value: '#000000' },
  { name: 'Ink', value: '#0a0a0a' },
  { name: 'Slate', value: '#161822' },
  { name: 'Deep', value: '#0d1b2a' },
  { name: 'Paper', value: '#f5f5f5' },
] as const

const FONTS: readonly { value: FontConfig['family']; label: string }[] = [
  { value: 'mono', label: 'MONO' },
  { value: 'sans', label: 'SANS' },
  { value: 'serif', label: 'SERIF' },
]

export function BannerForm({
  config,
  onChange,
  actions,
  handle,
  onAssetSaved,
}: {
  config: AnimationConfig
  onChange: (config: AnimationConfig) => void
  /** Save, rendered under the preview rather than below the whole form. */
  actions?: ReactNode
  /**
   * The profile this banner belongs to. Omitted during onboarding, where the
   * giftro does not exist yet and so nothing can be uploaded against it.
   */
  handle?: string
  /** Persists an uploaded asset's URL onto the profile. */
  onAssetSaved?: (patch: { bannerUrl: string }) => Promise<AssetSaved>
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
      <BannerPreview
        config={config}
        onChange={onChange}
        actions={actions}
        handle={handle}
        onAssetSaved={onAssetSaved}
      />

      <div className="space-y-5">
        <fieldset className="space-y-3">
          <Legend>PRESETS</Legend>
          <p className="font-data text-[10px] leading-relaxed text-white/55">
            A look to start from. It changes the style and the type, not your
            words, socials or export settings.
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {BANNER_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => onChange(applyBannerPreset(config, preset))}
                className="cut-sm group flex min-h-11 items-center gap-2 border border-white/10 bg-black/30 px-2 py-1.5 text-start transition hover:border-white/25"
              >
                <span
                  className="cut-sm relative h-7 w-7 shrink-0 overflow-hidden border border-white/10"
                  style={{ background: preset.background.backdrop }}
                >
                  <span
                    className="absolute inset-0 opacity-80"
                    style={{
                      background: `linear-gradient(135deg, ${preset.background.colors.join(', ')})`,
                    }}
                  />
                </span>
                <span className="min-w-0">
                  <span className="block font-display text-[9px] tracking-[0.16em] text-white/75 group-hover:text-white">
                    {preset.name}
                  </span>
                  <span className="block truncate font-data text-[9px] text-white/45">
                    {preset.blurb}
                  </span>
                </span>
              </button>
            ))}
          </div>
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
          <Field
            label="COLOUR"
            hint={config.background.colors.length > 1 ? 'spread across the style' : undefined}
          >
            <PaletteField
              value={config.background.colors}
              onChange={(value) => updateBackground('colors', value)}
              presets={COLOR_PRESETS}
            />
          </Field>
        </fieldset>

        <fieldset className="space-y-3">
          <Legend>TEXT</Legend>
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

        <button
          type="button"
          onClick={() => setAdvanced(!advanced)}
          aria-expanded={advanced}
          className="cut-sm flex w-full items-center gap-1.5 border border-white/10 bg-black/30 px-2.5 py-2 font-display text-[10px] tracking-[0.24em] text-white/55 transition hover:text-white/75"
        >
          <ChevronDown
            className={`h-3 w-3 transition-transform ${advanced ? 'rotate-180' : ''}`}
          />
          ADVANCED
        </button>

        {advanced && (
          <>
            <fieldset className="space-y-3">
              <Legend>MOTION</Legend>
              <p className="font-data text-[10px] leading-relaxed text-white/55">
                Every style reads these three, each in its own terms — density is
                particles here and cells there.
              </p>
              <Field label="DENSITY">
                <Slider
                  value={config.background.density}
                  onChange={(value) => updateBackground('density', value)}
                  min={0}
                  max={100}
                />
              </Field>
              <Field label="SPEED" hint="0 holds still, and exports small">
                <Slider
                  value={config.background.speed}
                  onChange={(value) => updateBackground('speed', value)}
                  min={0}
                  max={100}
                />
              </Field>
              <Field label="SCALE">
                <Slider
                  value={config.background.scale}
                  onChange={(value) => updateBackground('scale', value)}
                  min={0}
                  max={100}
                />
              </Field>
              <Field label="BACKDROP" hint="behind the animation">
                <ColorField
                  value={config.background.backdrop}
                  onChange={(value) => updateBackground('backdrop', value)}
                  presets={BACKDROP_PRESETS}
                />
              </Field>
            </fieldset>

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
              <p className="font-data text-[10px] leading-relaxed text-white/55">
                The role line is your identity's title, so it is edited there.
              </p>
            </fieldset>

            <fieldset className="space-y-3">
              <Legend>SOCIALS</Legend>
              <p className="font-data text-[10px] leading-relaxed text-white/55">
                Your comms, typed out with their mark. Switch one off to keep it
                off the banner without removing it from your sheet.
              </p>

              {config.socials.length === 0 && (
                <p className="font-data text-[10px] text-white/55">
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
                    className={`cut-sm flex w-full items-center gap-2 border px-2.5 py-2 text-start transition ${
                      social.enabled
                        ? 'border-aqua-500/30 bg-aqua-500/5'
                        : 'border-white/10 bg-black/30 opacity-55'
                    }`}
                  >
                    <MarkIcon
                      mark={commMark({ label: social.type })}
                      className={`h-3.5 w-3.5 shrink-0 ${
                        social.enabled ? 'text-aqua-500' : 'text-white/55'
                      }`}
                    />
                    <span className="truncate font-data text-[11px] text-white/70">
                      {social.handle}
                    </span>
                    <span className="flex-1" />
                    <span className="shrink-0 font-display text-[9px] tracking-[0.18em] text-white/55">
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
    <legend className="mb-2 w-full border-b border-white/10 pb-1.5 font-display text-[10px] tracking-[0.28em] text-white/55">
      {children}
    </legend>
  )
}

/** The same canvas the sheet draws, so what you tune is what ships. */
function BannerPreview({
  config,
  onChange,
  actions,
  handle,
  onAssetSaved,
}: {
  config: AnimationConfig
  onChange: (config: AnimationConfig) => void
  actions?: ReactNode
  handle?: string
  onAssetSaved?: (patch: { bannerUrl: string }) => Promise<AssetSaved>
}) {
  const { canvasRef, isPlaying, play, pause, durationMs, width, height } =
    useBannerCanvas(config)

  return (
    <div className="lg:sticky lg:top-6 lg:self-start">
      <div className="mb-2 flex items-center justify-between font-display text-[10px] tracking-[0.2em] text-white/55">
        <span>PREVIEW</span>
        <span className="font-data tracking-normal">
          {width}×{height} · {(durationMs / 1000).toFixed(1)}s
        </span>
      </div>

      <div
        className="cut-sm well relative w-full p-2"
        style={{ '--accent': config.background.colors[0] } as React.CSSProperties}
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

      {/*
        Save and export live against the canvas, not at the foot of the form.
        The options column is taller than the screen, so anything below it was
        somewhere you had to go looking — and this column is sticky, so from
        here they stay in view however far down the options you are.
      */}
      {actions}

      <BannerExport
        config={config}
        onChange={onChange}
        handle={handle}
        onAssetSaved={onAssetSaved}
        leading={
          <button
            type="button"
            onClick={isPlaying ? pause : play}
            className="cut-sm slab flex items-center gap-1.5 px-3 py-2 font-display text-[10px] tracking-[0.2em] text-white/65 transition hover:text-white"
          >
            {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            {isPlaying ? 'PAUSE' : 'PLAY'}
          </button>
        }
      />
    </div>
  )
}
