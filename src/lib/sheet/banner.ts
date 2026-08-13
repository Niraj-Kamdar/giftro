// `banner_config` is stored as opaque JSON — validation checks only that it is
// an object under 8KB, deliberately, so the animation engine owns its own shape
// instead of the request parser duplicating it.
//
// The consequence is that nothing reading it may assume a shape. Every field is
// merged over `getDefaultConfig()` and range-checked here, so a hand-written or
// half-migrated row renders a plain banner rather than throwing inside a canvas
// draw call.

import { getDefaultConfig } from '../animationEngine'
import type {
  AnimationConfig,
  BackgroundType,
  CompressionSettings,
  FontConfig,
  PlaybackSpeed,
  Social,
  SocialType,
} from '../types'

const BACKGROUND_TYPES: readonly BackgroundType[] = ['particle', 'matrix', 'gameoflife', 'plain']
const FONT_FAMILIES: readonly FontConfig['family'][] = ['mono', 'sans', 'serif']
const SOCIAL_TYPES: readonly SocialType[] = ['x', 'sns', 'ens', 'youtube', 'github']
const PLAYBACK_SPEEDS: readonly PlaybackSpeed[] = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4]
const OPTIMIZATION_LEVELS: readonly CompressionSettings['optimizationLevel'][] = [1, 2, 3]
const MAX_SOCIALS = 8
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

    if (typeof type !== 'string' || !(SOCIAL_TYPES as readonly string[]).includes(type)) return kept
    if (typeof handle !== 'string' || handle.length === 0 || handle.length > 120) return kept

    kept.push({ type: type as SocialType, handle, enabled: bool(item, 'enabled', true) })
    return kept
  }, [])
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
    background: {
      type: literal(background.type, BACKGROUND_TYPES, defaults.background.type),
      color: hex(background, 'color', defaults.background.color),
      width: num(background, 'width', defaults.background.width, 200, 1200),
      height: num(background, 'height', defaults.background.height, 80, 600),
    },
    gif: {
      fps: num(gif, 'fps', defaults.gif.fps, 4, 20),
      playbackSpeed: literal(gif.playbackSpeed, PLAYBACK_SPEEDS, defaults.gif.playbackSpeed),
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
export function starterBannerConfig(displayName: string, title: string | null): AnimationConfig {
  const defaults = getDefaultConfig()

  return {
    ...defaults,
    socials: [],
    name: displayName.trim() || defaults.name,
    role: title?.trim() || defaults.role,
  }
}
