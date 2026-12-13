/**
 * Named starting points for the banner gallery.
 *
 * A preset is a look, not a banner: it replaces the background and the type,
 * and keeps the words, the socials and every export setting. Choosing one
 * after typing your name must not retype it for you.
 *
 * Plain data, so the gallery is a map over this list and adding a preset is
 * one entry. Each one is validated on read like any stored config (see
 * `sheet/banner.ts`), so a value outside a style's range degrades, not throws.
 */

import type { AnimationConfig, BackgroundConfig, FontConfig } from './types'
import { isBackgroundType } from './backgrounds'

/** The fields a preset owns. Width, height and the rest are the profile's. */
type PresetBackground = Pick<
  BackgroundConfig,
  'type' | 'colors' | 'backdrop' | 'density' | 'speed' | 'scale'
>

type PresetFont = Pick<FontConfig, 'family' | 'color' | 'bold' | 'italic'>

export type BannerPreset = {
  id: string
  name: string
  /** One line in the gallery, under the name. */
  blurb: string
  background: PresetBackground
  font: PresetFont
}

/** Dark, high-contrast starters: a banner is read on someone else's page. */
export const BANNER_PRESETS: readonly BannerPreset[] = [
  {
    id: 'terminal',
    name: 'TERMINAL',
    blurb: 'green rain, mono type',
    background: {
      type: 'matrix',
      colors: ['#00f5d4'],
      backdrop: '#000000',
      density: 60,
      speed: 55,
      scale: 45,
    },
    font: { family: 'mono', color: '#00f5d4', bold: false, italic: false },
  },
  {
    id: 'aurora',
    name: 'AURORA',
    blurb: 'slow waves, soft sans',
    background: {
      type: 'waves',
      colors: ['#9b5de5', '#00bbf9'],
      backdrop: '#04040a',
      density: 45,
      speed: 30,
      scale: 55,
    },
    font: { family: 'sans', color: '#ffffff', bold: true, italic: false },
  },
  {
    id: 'starfield',
    name: 'STARFIELD',
    blurb: 'drifting sky, mono type',
    background: {
      type: 'starfield',
      colors: ['#00bbf9', '#f15bb5'],
      backdrop: '#000000',
      density: 55,
      speed: 25,
      scale: 50,
    },
    font: { family: 'mono', color: '#ffffff', bold: false, italic: false },
  },
  {
    id: 'ember',
    name: 'EMBER',
    blurb: 'warm sparks, serif type',
    background: {
      type: 'particle',
      colors: ['#ff6b35', '#fee440'],
      backdrop: '#0a0a0a',
      density: 45,
      speed: 40,
      scale: 50,
    },
    font: { family: 'serif', color: '#fee440', bold: false, italic: false },
  },
  {
    id: 'circuit',
    name: 'CIRCUIT',
    blurb: 'aqua grid, mono type',
    background: {
      type: 'grid',
      colors: ['#00f5d4'],
      backdrop: '#0d1b2a',
      density: 50,
      speed: 35,
      scale: 45,
    },
    font: { family: 'mono', color: '#e8fbff', bold: true, italic: false },
  },
  {
    id: 'paper',
    name: 'PAPER',
    blurb: 'light and flat, sans type',
    background: {
      type: 'plain',
      colors: ['#161822'],
      backdrop: '#f5f5f5',
      density: 0,
      speed: 0,
      scale: 50,
    },
    font: { family: 'sans', color: '#161822', bold: true, italic: false },
  },
]

/**
 * The look of a preset over the banner as it stands. Deliberately a merge
 * rather than a replacement: everything a preset does not name stays.
 */
export function applyBannerPreset(
  config: AnimationConfig,
  preset: BannerPreset,
): AnimationConfig {
  return {
    ...config,
    font: { ...config.font, ...preset.font },
    background: { ...config.background, ...preset.background },
  }
}

/** Last line of defence for a preset added with a typo in its style name. */
export function isRenderablePreset(preset: BannerPreset): boolean {
  return isBackgroundType(preset.background.type)
}
