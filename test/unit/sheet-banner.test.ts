import { describe, expect, it } from 'vitest'
import { getDefaultConfig } from '../../src/lib/animationEngine'
import { resolveBannerConfig, starterBannerConfig } from '../../src/lib/sheet/banner'
import { COMM_PRESETS } from '../../src/lib/sheet/view'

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

  it('keeps the socials the banner types out, as comm labels', () => {
    const config = resolveBannerConfig({
      socials: [
        { type: 'GITHUB', handle: 'Niraj-Kamdar', enabled: true },
        { type: 'X', handle: '0xkniraj', enabled: false },
      ],
    })

    expect(config.socials).toEqual([
      { type: 'GITHUB', handle: 'Niraj-Kamdar', enabled: true },
      { type: 'X', handle: '0xkniraj', enabled: false },
    ])
  })

  it('migrates the five lowercase types a v1 banner was saved with', () => {
    const config = resolveBannerConfig({
      socials: [
        { type: 'github', handle: 'Niraj-Kamdar', enabled: true },
        { type: 'x', handle: '0xkniraj', enabled: false },
        { type: 'youtube', handle: 'niraj', enabled: true },
      ],
    })

    expect(config.socials).toEqual([
      { type: 'GITHUB', handle: 'Niraj-Kamdar', enabled: true },
      { type: 'X', handle: '0xkniraj', enabled: false },
      { type: 'YOUTUBE', handle: 'niraj', enabled: true },
    ])
  })

  it('folds the old sns and ens suffixes into the handle they were shown with', () => {
    // v1 stored `0xkniraj` under `sns` and appended `.sol` at render time.
    const config = resolveBannerConfig({
      socials: [
        { type: 'sns', handle: '0xkniraj', enabled: true },
        { type: 'ens', handle: 'niraj', enabled: true },
      ],
    })

    expect(config.socials.map((social) => social.handle)).toEqual([
      '0xkniraj.sol',
      'niraj.eth',
    ])
  })

  it('does not double up a suffix the stored handle already carried', () => {
    const config = resolveBannerConfig({
      socials: [{ type: 'sns', handle: '0xkniraj.sol', enabled: true }],
    })

    expect(config.socials[0].handle).toBe('0xkniraj.sol')
  })

  it('drops only the malformed social entries, not the whole list', () => {
    const config = resolveBannerConfig({
      socials: [
        { type: 'GITHUB', handle: 'Niraj-Kamdar', enabled: true },
        { type: 'myspace', handle: 'nope' },
        { type: 'X' },
        'not an object',
      ],
    })

    expect(config.socials).toEqual([{ type: 'GITHUB', handle: 'Niraj-Kamdar', enabled: true }])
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

  it('seeds its socials from the comms entered on the identity step', () => {
    const config = starterBannerConfig('Niraj Kamdar', 'BUILDER', [
      { label: 'X', handle: '0xkniraj' },
      { label: 'GITHUB', handle: 'Niraj-Kamdar' },
    ])

    expect(config.socials).toEqual([
      { type: 'X', handle: '0xkniraj', enabled: true },
      { type: 'GITHUB', handle: 'Niraj-Kamdar', enabled: true },
    ])
  })

  it('ignores the comm rows left blank', () => {
    const config = starterBannerConfig('Niraj Kamdar', null, [
      { label: 'X', handle: '  ' },
      { label: 'GITHUB', handle: 'Niraj-Kamdar' },
    ])

    expect(config.socials).toEqual([
      { type: 'GITHUB', handle: 'Niraj-Kamdar', enabled: true },
    ])
  })

  it('takes SITE and MAIL too — both have a mark the canvas can draw', () => {
    const config = starterBannerConfig('Niraj Kamdar', null, [
      { label: 'SITE', handle: 'niraj.dev' },
      { label: 'MAIL', handle: 'gm@niraj.dev' },
      { label: 'X', handle: '0xkniraj' },
    ])

    expect(config.socials.map((social) => social.type)).toEqual(['SITE', 'MAIL', 'X'])
  })

  it('caps the list so a fully filled identity does not make an endless banner', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      label: COMM_PRESETS[i].label,
      handle: `handle-${i}`,
    }))

    expect(starterBannerConfig('N', null, many).socials.length).toBeLessThanOrEqual(8)
  })

  it('falls back to the defaults when the identity step is still blank', () => {
    const config = starterBannerConfig('   ', null)

    expect(config.name).toBe(defaults.name)
    expect(config.role).toBe(defaults.role)
  })
})
