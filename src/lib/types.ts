import type { Options } from './backgrounds/types'

// The style registry defines what a background can be, so the union is derived
// from it rather than written out here and kept in step by hand.
export type { BackgroundType } from './backgrounds'

/**
 * Which comm a banner line is for — a `COMM_PRESETS` label such as `X` or
 * `GITHUB`, not a closed union.
 *
 * It used to be five lowercase names of its own, which meant the banner had a
 * private idea of what a social is and you retyped every handle you had
 * already entered on the identity form. Sharing the label with the sheet is
 * what lets the banner be derived from identity and lets the canvas look up a
 * brand mark for it.
 */
export type SocialType = string

export interface Social {
  type: SocialType
  handle: string
  enabled: boolean
}

export interface FontConfig {
  family: 'mono' | 'sans' | 'serif'
  size: number // 16-32
  color: string // hex color
  bold: boolean
  italic: boolean
}

/**
 * A background is a style plus the options every style reads — see
 * `backgrounds/types.ts` for what each one means.
 *
 * The v1 shape was `{ type, color, width, height }`: one colour, and everything
 * else a constant inside the style's own file. A row saved under that shape is
 * migrated on read in `sheet/banner.ts`, where its single `color` becomes a
 * one-entry palette.
 */
export type BackgroundConfig = Options & {
  type: import('./backgrounds').BackgroundType
}

export interface CompressionSettings {
  enabled: boolean
  lossy: number // 0-200 (0 = lossless, 30-80 recommended)
  optimizationLevel: 1 | 2 | 3
  colors: number | null // 2-256, null = no reduction
}

export type PlaybackSpeed = 0.5 | 1 | 1.5 | 2 | 2.5 | 3 | 3.5 | 4

/**
 * Every speed a stored banner may carry, in the order the editor offers them.
 * Shared by the banner reader (which rejects anything else) and the export
 * controls, so the two cannot disagree about what is allowed.
 */
export const PLAYBACK_SPEEDS: readonly PlaybackSpeed[] = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4]

export interface GifSettings {
  fps: number // 4-20, controls quality/smoothness (more frames = smoother)
  playbackSpeed: PlaybackSpeed // How fast the GIF plays
  /**
   * A size to come in under, in bytes, or `null` to use `compression` exactly
   * as written.
   *
   * A budget is the useful default because nobody wants to discover the number
   * that produces a small enough file by trying values — a README banner has to
   * be small, and how it gets there is not interesting. Setting it to null is
   * what "tune by hand" means.
   */
  budget: number | null
  compression: CompressionSettings
}

/** README banners live in a page people wait for. */
export const DEFAULT_BUDGET_BYTES = 1024 * 1024

export const BUDGET_CHOICES = [
  { label: 'UNDER 1 MB', value: DEFAULT_BUDGET_BYTES },
  { label: 'UNDER 2 MB', value: DEFAULT_BUDGET_BYTES * 2 },
  { label: 'BY HAND', value: 0 },
] as const

export interface AnimationConfig {
  introText: string
  name: string
  role: string
  socials: Social[]
  font: FontConfig
  background: BackgroundConfig
  gif: GifSettings
}

/**
 * `mark` names the brand glyph to draw to the left of the text while a step is
 * on screen — see `lib/brand.ts`. Only the steps that type out a social carry
 * one, so an intro or a name step stays exactly the object it always was.
 */
export type AnimationStep =
  | { type: 'type'; text: string; mark?: string }
  | { type: 'delete'; count: number }
  | { type: 'append'; text: string }
  | { type: 'prepend'; text: string }
  | { type: 'pause'; duration: number; mark?: string }

export interface FrameState {
  text: string
  cursorVisible: boolean
  backgroundFrame: number
  /** Brand mark to draw beside the text, or null when the line is plain. */
  mark: string | null
  /**
   * Index in `text` where the marked segment starts, so the glyph sits against
   * the handle it labels rather than at the head of the whole line.
   */
  markAt: number
}

/**
 * How the five old lowercase social types map onto comm labels, so a banner
 * config saved before this still types out the same handles.
 *
 * `sns` and `ens` also carried a suffix the handle did not include, which is
 * why they are migrated by appending it — a stored `0xkniraj` under `sns` was
 * always displayed as `0xkniraj.sol`.
 */
export const LEGACY_SOCIAL_TYPES: Record<string, { label: string; suffix?: string }> = {
  x: { label: 'X' },
  github: { label: 'GITHUB' },
  youtube: { label: 'YOUTUBE' },
  sns: { label: 'SNS', suffix: '.sol' },
  ens: { label: 'ENS', suffix: '.eth' },
}

// Font families mapping
export const FONT_FAMILIES: Record<FontConfig['family'], string> = {
  mono: "'JetBrains Mono', 'Fira Code', monospace",
  sans: "'Inter', 'Helvetica Neue', sans-serif",
  serif: "'Georgia', 'Times New Roman', serif",
}

// Preset colors for quick selection
export const COLOR_PRESETS = [
  { name: 'Lavender', value: '#9b5de5' },
  { name: 'Pink', value: '#f15bb5' },
  { name: 'Banana', value: '#fee440' },
  { name: 'Sky', value: '#00bbf9' },
  { name: 'Aqua', value: '#00f5d4' },
  { name: 'Orange', value: '#ff6b35' },
  { name: 'Green', value: '#2ec4b6' },
  { name: 'Red', value: '#e63946' },
]

// Helper to generate glow color from hex
export function hexToGlow(hex: string, opacity = 0.3): string {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  return `rgba(${r}, ${g}, ${b}, ${opacity})`
}

// Helper to darken a hex color
export function darkenHex(hex: string, amount = 0.2): string {
  const r = Math.max(0, Math.floor(parseInt(hex.slice(1, 3), 16) * (1 - amount)))
  const g = Math.max(0, Math.floor(parseInt(hex.slice(3, 5), 16) * (1 - amount)))
  const b = Math.max(0, Math.floor(parseInt(hex.slice(5, 7), 16) * (1 - amount)))
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`
}
