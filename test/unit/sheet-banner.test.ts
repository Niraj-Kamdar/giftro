import { describe, expect, it } from 'vitest'
import { getDefaultConfig } from '../../src/lib/animationEngine'
import {
  resolveBannerConfig,
  starterBannerConfig,
  syncBannerToIdentity,
} from '../../src/lib/sheet/banner'
import { COMMS } from '../../src/lib/comms'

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

  it('migrates a v1 background, whose colour was a single hex', () => {
    // Rows saved before styles took options have `color` and none of the knobs.
    const config = resolveBannerConfig({
      background: { type: 'gameoflife', color: '#00f5d4', width: 800, height: 200 },
    })

    expect(config.background.colors).toEqual(['#00f5d4'])
    expect(config.background.type).toBe('gameoflife')
    expect(config.background.backdrop).toBe(defaults.background.backdrop)
    expect(config.background.density).toBe(defaults.background.density)
  })

  it('prefers a palette over the v1 colour when a row carries both', () => {
    const config = resolveBannerConfig({
      background: { color: '#00f5d4', colors: ['#ff0000', '#0000ff'] },
    })

    expect(config.background.colors).toEqual(['#ff0000', '#0000ff'])
  })

  it('never resolves an empty palette, which every style would index into', () => {
    expect(resolveBannerConfig({ background: { colors: [] } }).background.colors).toEqual(
      defaults.background.colors,
    )
    expect(
      resolveBannerConfig({ background: { colors: ['red', 42, null] } }).background.colors,
    ).toEqual(defaults.background.colors)
  })

  it('drops the malformed entries from a palette that is partly usable', () => {
    const config = resolveBannerConfig({ background: { colors: ['#ff0000', 'blue', '#0000ff'] } })

    expect(config.background.colors).toEqual(['#ff0000', '#0000ff'])
  })

  it('caps the palette rather than storing a gradient nobody can see', () => {
    const config = resolveBannerConfig({
      background: { colors: Array.from({ length: 40 }, () => '#ff0000') },
    })

    expect(config.background.colors).toHaveLength(5)
  })

  it('clamps the knobs, which are 0-100 everywhere they are read', () => {
    const config = resolveBannerConfig({
      background: { density: 900, speed: -30, scale: Number.NaN },
    })

    expect(config.background.density).toBe(100)
    expect(config.background.speed).toBe(0)
    expect(config.background.scale).toBe(defaults.background.scale)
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
      label: COMMS[i].label,
      handle: `handle-${i}`,
    }))

    expect(starterBannerConfig('N', null, many).socials.length).toBeLessThanOrEqual(8)
  })

  it('leaves the role empty rather than inventing one', () => {
    // The banner has no role field of its own any more — it is the identity's
    // title — so a placeholder here would be a line nobody could remove.
    const config = starterBannerConfig('   ', null)

    expect(config.name).toBe(defaults.name)
    expect(config.role).toBe('')
  })
})

describe('syncBannerToIdentity', () => {
  const base = starterBannerConfig('Niraj Kamdar', 'BUILDER', [
    { label: 'X', handle: '0xkniraj' },
  ])

  it('takes the role from the identity title', () => {
    const synced = syncBannerToIdentity(base, { title: 'FOUNDER', comms: [] })

    expect(synced.role).toBe('FOUNDER')
  })

  it('clears the role when the title is cleared', () => {
    expect(syncBannerToIdentity(base, { title: '  ', comms: [] }).role).toBe('')
  })

  it('picks up a comm added after the banner was authored', () => {
    const synced = syncBannerToIdentity(base, {
      title: 'BUILDER',
      comms: [
        { label: 'X', handle: '0xkniraj' },
        { label: 'GITHUB', handle: 'Niraj-Kamdar' },
      ],
    })

    expect(synced.socials.map((social) => social.type)).toEqual(['X', 'GITHUB'])
  })

  it('drops a comm removed from the identity', () => {
    // This is the whole point of syncing rather than offering a button: a
    // banner could otherwise keep typing out a handle the sheet no longer has.
    const synced = syncBannerToIdentity(base, { title: 'BUILDER', comms: [] })

    expect(synced.socials).toEqual([])
  })

  it('keeps a network switched off switched off', () => {
    const off = { ...base, socials: [{ type: 'X', handle: '0xkniraj', enabled: false }] }

    const synced = syncBannerToIdentity(off, {
      title: 'BUILDER',
      comms: [
        { label: 'X', handle: '0xkniraj' },
        { label: 'GITHUB', handle: 'Niraj-Kamdar' },
      ],
    })

    expect(synced.socials).toEqual([
      { type: 'X', handle: '0xkniraj', enabled: false },
      { type: 'GITHUB', handle: 'Niraj-Kamdar', enabled: true },
    ])
  })

  it('follows a handle edited on the identity form', () => {
    const synced = syncBannerToIdentity(base, {
      title: 'BUILDER',
      comms: [{ label: 'X', handle: 'niraj' }],
    })

    expect(synced.socials[0].handle).toBe('niraj')
  })

  it('leaves everything the banner actually owns alone', () => {
    const synced = syncBannerToIdentity(base, { title: 'BUILDER', comms: [] })

    expect(synced.introText).toBe(base.introText)
    expect(synced.name).toBe(base.name)
    expect(synced.font).toEqual(base.font)
    expect(synced.background).toEqual(base.background)
    expect(synced.gif).toEqual(base.gif)
  })
})
