// The background styles, in the order the editor offers them.
//
// This registry is the only place that knows what styles exist. Adding one is a
// file plus a line here — the editor's style picker, the config validator's
// allow-list and the renderer all read it, so none of them can fall out of step
// with the others.

import { grid } from './grid'
import { life } from './life'
import { matrix } from './matrix'
import { particles } from './particles'
import { plain } from './plain'
import { starfield } from './starfield'
import { waves } from './waves'
import type { Options, Painter, Style } from './types'

export type { Options, Painter, Style } from './types'
export { BACKGROUND_HZ, stepsBy } from './types'

/**
 * Keys are what `banner_config` stores, so they are frozen — `particle`,
 * `gameoflife` and the rest are spelled the way rows already on disk spell them.
 */
export const STYLES = {
  particle: particles,
  matrix,
  gameoflife: life,
  starfield,
  waves,
  grid,
  plain,
} as const satisfies Record<string, Style>

export type BackgroundType = keyof typeof STYLES

export const BACKGROUND_TYPES = Object.keys(STYLES) as BackgroundType[]

export function isBackgroundType(value: unknown): value is BackgroundType {
  return typeof value === 'string' && value in STYLES
}

/**
 * Builds the painter for a config. Everything a style needs is on the config,
 * so nothing downstream has to thread width, height and colour separately.
 *
 * Typed structurally rather than against `BackgroundConfig` so that this module
 * stays the definition of what a background is, and `lib/types` the one that
 * imports it.
 */
export function createPainter(background: Options & { type: BackgroundType }): Painter {
  return STYLES[background.type].create(background)
}
