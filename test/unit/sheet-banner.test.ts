import { describe, expect, it } from 'vitest'
import { getDefaultConfig } from '../../src/lib/animationEngine'
import { resolveBannerConfig, starterBannerConfig } from '../../src/lib/sheet/banner'

const defaults = getDefaultConfig()

describe('resolveBannerConfig', () => {
  it('falls back to a renderable config when the column is empty', () => {
    const config = resolveBannerConfig(null)

    expect(config.background.type).toBe(defaults.background.type)
    expect(config.font.size).toBe(defaults.font.size)
    expect(config.gif.fps).toBe(defaults.gif.fps)
  })

  it('does not trust a non-object', () => {
    // The column is opaque JSON, so these are all reachable without a bug.
    for (const stored of ['a string', 42, [], true]) {
      expect(resolveBannerConfig(stored).name).toBe(defaults.name)
    }
  })

  it('keeps what a stored config legitimately sets', () => {
    const config = resolveBannerConfig({
      introText: 'Hey there! I am',
      name: 'Niraj Kamdar',
      role: 'Software Engineer',
      font: { family: 'serif', size: 30, color: '#00f5d4', bold: true, italic: false },
      background: { type: 'matrix', color: '#9b5de5', width: 800, height: 200 },
    })

    expect(config.name).toBe('Niraj Kamdar')
    expect(config.font.family).toBe('serif')
    expect(config.font.size).toBe(30)
    expect(config.font.color).toBe('#00f5d4')
    expect(config.background.type).toBe('matrix')
    expect(config.background.width).toBe(800)
  })

  it('rejects a background type the renderer has no branch for', () => {
    const config = resolveBannerConfig({ background: { type: 'fireworks' } })

    expect(config.background.type).toBe(defaults.background.type)
  })

  it('rejects a colour that is not a hex triplet', () => {
    // These reach a canvas fillStyle, where a bad value silently paints black.
    expect(resolveBannerConfig({ font: { color: 'red' } }).font.color).toBe(defaults.font.color)
    expect(resolveBannerConfig({ font: { color: '#fff' } }).font.color).toBe(defaults.font.color)
    expect(resolveBannerConfig({ font: { color: '#00f5d4' } }).font.color).toBe('#00f5d4')
  })

  it('clamps dimensions instead of allocating an absurd canvas', () => {
    const huge = resolveBannerConfig({ background: { width: 99999, height: 99999 } })
    const tiny = resolveBannerConfig({ background: { width: -5, height: 0 } })

    expect(huge.background.width).toBe(1200)
    expect(huge.background.height).toBe(600)
    expect(tiny.background.width).toBe(200)
    expect(tiny.background.height).toBe(80)
  })

  it('treats NaN and Infinity as absent rather than clamping them', () => {
    // Infinity would clamp to the maximum if it were merely out of range, but
    // it is not a finite number, so it takes the default like NaN does.
    const config = resolveBannerConfig({
      background: { width: Number.NaN, height: Number.POSITIVE_INFINITY },
    })

    expect(config.background.width).toBe(defaults.background.width)
    expect(config.background.height).toBe(defaults.background.height)
  })

  it('keeps the socials the banner types out', () => {
    const config = resolveBannerConfig({
      socials: [
        { type: 'github', handle: 'Niraj-Kamdar', enabled: true },
        { type: 'x', handle: '0xkniraj', enabled: false },
      ],
    })

    expect(config.socials).toEqual([
      { type: 'github', handle: 'Niraj-Kamdar', enabled: true },
      { type: 'x', handle: '0xkniraj', enabled: false },
    ])
  })

  it('drops only the malformed social entries, not the whole list', () => {
    const config = resolveBannerConfig({
      socials: [
        { type: 'github', handle: 'Niraj-Kamdar', enabled: true },
        { type: 'myspace', handle: 'nope' },
        { type: 'x' },
        'not an object',
      ],
    })

    expect(config.socials).toEqual([{ type: 'github', handle: 'Niraj-Kamdar', enabled: true }])
  })

  it('preserves a null colour reduction rather than coercing it to a number', () => {
    expect(resolveBannerConfig({}).gif.compression.colors).toBeNull()
    expect(
      resolveBannerConfig({ gif: { compression: { colors: 64 } } }).gif.compression.colors,
    ).toBe(64)
  })

  it('rejects a playback speed outside the supported set', () => {
    expect(resolveBannerConfig({ gif: { playbackSpeed: 7 } }).gif.playbackSpeed).toBe(
      defaults.gif.playbackSpeed,
    )
    expect(resolveBannerConfig({ gif: { playbackSpeed: 2 } }).gif.playbackSpeed).toBe(2)
  })
})

describe('starterBannerConfig', () => {
  it('seeds the banner from what the person already typed', () => {
    const config = starterBannerConfig('Niraj Kamdar', 'BUILDER')

    expect(config.name).toBe('Niraj Kamdar')
    expect(config.role).toBe('BUILDER')
  })

  it('starts with no socials rather than the placeholder ones', () => {
    expect(starterBannerConfig('Niraj Kamdar', 'BUILDER').socials).toEqual([])
  })

  it('falls back to the defaults when the identity step is still blank', () => {
    const config = starterBannerConfig('   ', null)

    expect(config.name).toBe(defaults.name)
    expect(config.role).toBe(defaults.role)
  })
})
