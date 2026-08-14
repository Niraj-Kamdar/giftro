// `banner_config` is stored as opaque JSON — validation checks only that it is
// an object under 8KB, deliberately, so the animation engine owns its own shape
// instead of the request parser duplicating it.
//
// The consequence is that nothing reading it may assume a shape. Every field is
// merged over `getDefaultConfig()` and range-checked here, so a hand-written or
// half-migrated row renders a plain banner rather than throwing inside a canvas
// draw call.

import { getDefaultConfig } from '../animationEngine'
import { DEFAULT_BUDGET_BYTES, LEGACY_SOCIAL_TYPES } from '../types'
import type {
  AnimationConfig,
  BackgroundConfig,
  CompressionSettings,
  FontConfig,
  PlaybackSpeed,
  Social,
} from '../types'
import { isBackgroundType } from '../backgrounds'
import { COMMS } from '../comms'
import type { Comm } from '../validation/profile'

const FONT_FAMILIES: readonly FontConfig['family'][] = ['mono', 'sans', 'serif']
const SOCIAL_LABELS = new Set(COMMS.map((preset) => preset.label))
const PLAYBACK_SPEEDS: readonly PlaybackSpeed[] = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4]
const OPTIMIZATION_LEVELS: readonly CompressionSettings['optimizationLevel'][] = [1, 2, 3]
const MAX_SOCIALS = 8
/** Enough for a gradient or a Life age ramp; past this it is just noise. */
const MAX_PALETTE = 5
const HEX = /^#[0-9a-f]{6}$/i

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function str(source: Record<string, unknown>, key: string, fallback: string, max = 120): string {
  const value = source[key]
  return typeof value === 'string' && value.length <= max ? value : fallback
}

function num(
  source: Record<string, unknown>,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const value = source[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

function bool(source: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const value = source[key]
  return typeof value === 'boolean' ? value : fallback
}

function hex(source: Record<string, unknown>, key: string, fallback: string): string {
  const value = source[key]
  return typeof value === 'string' && HEX.test(value) ? value : fallback
}

/** Picks a value out of a fixed set of allowed literals, of any primitive type. */
function literal<T extends string | number>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return (allowed as readonly unknown[]).includes(value) ? (value as T) : fallback
}

/**
 * The banner types out the socials the author added to it, so they are real
 * content rather than decoration and have to survive the round trip. Anything
 * malformed is dropped entry-by-entry rather than failing the whole config.
 */
function socials(value: unknown): Social[] {
  if (!Array.isArray(value)) return []

  return value.slice(0, MAX_SOCIALS).reduce<Social[]>((kept, entry) => {
    const item = record(entry)
    const type = item.type
    const handle = item.handle

    if (typeof type !== 'string') return kept
    if (typeof handle !== 'string' || handle.length === 0 || handle.length > 120) return kept

    // Rows saved before the banner shared labels with the sheet used five
    // lowercase names of its own, and `sns` / `ens` stored a handle without
    // the suffix that was displayed with it. Migrate on read so an old banner
    // keeps typing out exactly what it used to.
    const legacy = LEGACY_SOCIAL_TYPES[type]
    const label = legacy ? legacy.label : type.trim().toUpperCase()
    const text = legacy?.suffix && !handle.endsWith(legacy.suffix) ? handle + legacy.suffix : handle

    if (!SOCIAL_LABELS.has(label)) return kept

    kept.push({ type: label, handle: text, enabled: bool(item, 'enabled', true) })
    return kept
  }, [])
}

/**
 * The palette. One colour minimum, because every style indexes into it and an
 * empty list would be a crash inside a draw call rather than a dull banner.
 */
function palette(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback

  const kept = value.filter((entry): entry is string => typeof entry === 'string' && HEX.test(entry))
  return kept.length > 0 ? kept.slice(0, MAX_PALETTE) : fallback
}

/**
 * The background, including the migration off the v1 shape.
 *
 * A row saved before the styles took options has a single `background.color`
 * and none of the knobs. Its colour becomes a one-entry palette and the knobs
 * take their defaults, which are the middle of each style's range — so an old
 * banner re-renders close to how it looked, not identically. Exactly identical
 * was not worth pinning every style's former constants into the defaults.
 */
function backgroundConfig(
  source: Record<string, unknown>,
  defaults: BackgroundConfig,
): BackgroundConfig {
  const legacy = typeof source.color === 'string' && HEX.test(source.color) ? [source.color] : null

  return {
    type: isBackgroundType(source.type) ? source.type : defaults.type,
    colors: palette(source.colors, legacy ?? defaults.colors),
    backdrop: hex(source, 'backdrop', defaults.backdrop),
    density: num(source, 'density', defaults.density, 0, 100),
    speed: num(source, 'speed', defaults.speed, 0, 100),
    scale: num(source, 'scale', defaults.scale, 0, 100),
    width: num(source, 'width', defaults.width, 200, 1200),
    height: num(source, 'height', defaults.height, 80, 600),
  }
}

/** Produces a renderable config from whatever happens to be in the column. */
export function resolveBannerConfig(stored: unknown): AnimationConfig {
  const defaults = getDefaultConfig()
  const source = record(stored)

  const font = record(source.font)
  const background = record(source.background)
  const gif = record(source.gif)
  const compression = record(gif.compression)

  return {
    introText: str(source, 'introText', defaults.introText, 60),
    name: str(source, 'name', defaults.name, 60),
    role: str(source, 'role', defaults.role, 60),
    socials: socials(source.socials),
    font: {
      family: literal(font.family, FONT_FAMILIES, defaults.font.family),
      size: num(font, 'size', defaults.font.size, 12, 48),
      color: hex(font, 'color', defaults.font.color),
      bold: bool(font, 'bold', defaults.font.bold),
      italic: bool(font, 'italic', defaults.font.italic),
    },
    background: backgroundConfig(background, defaults.background),
    gif: {
      fps: num(gif, 'fps', defaults.gif.fps, 4, 20),
      playbackSpeed: literal(gif.playbackSpeed, PLAYBACK_SPEEDS, defaults.gif.playbackSpeed),
      // `null` is meaningful — it is what hands control to `compression` — so
      // it cannot be expressed as an out-of-range number. The floor is a size
      // the encoder can plausibly reach rather than an arbitrary minimum.
      budget:
        gif.budget === null
          ? null
          : num(gif, 'budget', defaults.gif.budget ?? DEFAULT_BUDGET_BYTES, 64 * 1024, 32 * 1024 * 1024),
      compression: {
        enabled: bool(compression, 'enabled', defaults.gif.compression.enabled),
        lossy: num(compression, 'lossy', defaults.gif.compression.lossy, 0, 200),
        optimizationLevel: literal(
          compression.optimizationLevel,
          OPTIMIZATION_LEVELS,
          defaults.gif.compression.optimizationLevel,
        ),
        // `null` is a meaningful value here (no reduction), so it cannot be
        // expressed as an out-of-range number and needs its own branch.
        colors:
          typeof compression.colors === 'number'
            ? num(compression, 'colors', 256, 2, 256)
            : null,
      },
    },
  }
}

/**
 * The starting banner for a profile being created, seeded from what the person
 * has already typed on the identity step so the first preview says their name
 * rather than the placeholder's.
 */
export function starterBannerConfig(
  displayName: string,
  title: string | null,
  comms: readonly Comm[] = [],
): AnimationConfig {
  const defaults = getDefaultConfig()

  return {
    ...defaults,
    socials: socialsFromComms(comms),
    name: displayName.trim() || defaults.name,
    // Not `|| defaults.role`: the banner has no role field of its own any more,
    // so a placeholder here would be a line the author cannot get rid of.
    role: title?.trim() ?? '',
  }
}

/**
 * Re-derives the parts of a banner that belong to the identity rather than to
 * the banner: the role line, and the socials it types out.
 *
 * This runs on every identity edit instead of behind a "pull from identity"
 * button, because the button was a second place to keep the same fact and it
 * was possible — normal, even — to save a banner still typing out a handle the
 * sheet no longer had. Enabled/disabled is the one thing the banner owns, so
 * switching a network off survives the sync.
 */
export function syncBannerToIdentity(
  config: AnimationConfig,
  identity: { title: string; comms: readonly Comm[] },
): AnimationConfig {
  const disabled = new Set(
    config.socials.filter((social) => !social.enabled).map((social) => social.type),
  )

  return {
    ...config,
    role: identity.title.trim(),
    socials: socialsFromComms(identity.comms).map((social) => ({
      ...social,
      enabled: !disabled.has(social.type),
    })),
  }
}

/**
 * The banner's social lines, taken from the comms already entered on the
 * identity form.
 *
 * These were two unrelated lists: you typed your GitHub handle into identity,
 * then typed it again into the banner form under a different set of names. The
 * banner is a view of the same identity, so it starts from the same handles —
 * and because both sides key off a comm label, the canvas can look up a brand
 * mark for each one.
 *
 * Every filled comm is taken, capped at MAX_SOCIALS so a full form does not
 * turn the banner into a minute-long scroll. A label with no brand mark of its
 * own still gets a globe, so no line types out unlabelled.
 */
export function socialsFromComms(comms: readonly Comm[]): Social[] {
  return comms
    .filter((comm) => comm.handle.trim())
    .slice(0, MAX_SOCIALS)
    .map((comm) => ({
      type: comm.label.trim().toUpperCase(),
      handle: comm.handle.trim(),
      enabled: true,
    }))
}
