// Presets are plain data merged over a live banner, so the properties worth
// pinning are: the look changes, nothing else does, and every value survives
// the same reader that a stored config goes through.

import { describe, expect, it } from 'vitest'
import {
  BANNER_PRESETS,
  applyBannerPreset,
  isRenderablePreset,
} from '../../src/lib/bannerPresets'
import { getDefaultConfig } from '../../src/lib/animationEngine'
import { resolveBannerConfig } from '../../src/lib/sheet/banner'

describe('BANNER_PRESETS', () => {
  it('has unique ids and a renderable style each', () => {
    expect(new Set(BANNER_PRESETS.map((preset) => preset.id)).size).toBe(BANNER_PRESETS.length)
    for (const preset of BANNER_PRESETS) expect(isRenderablePreset(preset)).toBe(true)
  })

  it('keeps the words, socials, geometry and export settings', () => {
    const config = getDefaultConfig()
    for (const preset of BANNER_PRESETS) {
      const next = applyBannerPreset(config, preset)

      expect(next.introText).toBe(config.introText)
      expect(next.name).toBe(config.name)
      expect(next.role).toBe(config.role)
      expect(next.socials).toEqual(config.socials)
      expect(next.gif).toEqual(config.gif)
      expect(next.background.width).toBe(config.background.width)
      expect(next.background.height).toBe(config.background.height)
    }
  })

  it('changes the look, and every preset survives the stored-config reader', () => {
    const config = getDefaultConfig()
    const seen = new Set<string>()

    for (const preset of BANNER_PRESETS) {
      const next = applyBannerPreset(config, preset)
      seen.add(`${next.background.type}:${next.background.colors.join(',')}`)

      // The same round trip a saved banner takes: JSON, then the range-checked
      // reader. A preset it would clamp was not a preset worth offering.
      const stored = resolveBannerConfig(JSON.parse(JSON.stringify(next)))

      expect(stored.background.type).toBe(preset.background.type)
      expect(stored.background.colors).toEqual(preset.background.colors)
      expect(stored.font.family).toBe(preset.font.family)
      expect(stored.font.color).toBe(preset.font.color)
    }

    expect(seen.size).toBe(BANNER_PRESETS.length)
  })
})
