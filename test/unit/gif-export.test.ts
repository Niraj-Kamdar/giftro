// The parts of export that can be checked without a canvas or a wasm binary:
// the frame-rate cap a budget imposes, and the gifsicle command a setting turns
// into. Rendering and encoding need a browser, so they are not tested here.

import { describe, expect, it } from 'vitest'
import { budgetFps, paletteFrameAt } from '../../src/lib/gifEncoder'
import { buildCommand, getDefaultCompressionSettings } from '../../src/lib/gifCompressor'
import {
  calculateDurationMs,
  generateAnimationSteps,
  getDefaultConfig,
  interpolateFrameAtTime,
} from '../../src/lib/animationEngine'
import { resolveBannerConfig } from '../../src/lib/sheet/banner'
import { DEFAULT_BUDGET_BYTES } from '../../src/lib/types'

describe('budgetFps', () => {
  it('caps the frame rate, since frames are what gifsicle cannot claw back', () => {
    expect(budgetFps(20)).toBe(10)
    expect(budgetFps(12)).toBe(10)
  })

  it('never raises a rate that is already low, which would grow the file', () => {
    expect(budgetFps(4)).toBe(4)
    expect(budgetFps(8)).toBe(8)
  })
})

describe('paletteFrameAt', () => {
  const config = getDefaultConfig()
  const steps = generateAnimationSteps(config)
  const fps = config.gif.fps
  const totalFrames = Math.ceil((calculateDurationMs(steps) / 1000) * fps)
  const textAt = (timeMs: number) => interpolateFrameAtTime(steps, timeMs).text.length

  it('does not pick the empty frame the banner opens on', () => {
    // The whole reason this function exists. gif.js builds its one colour
    // table from whichever frame it encodes first, and frame zero of a typing
    // animation is bare background — white text quantised against that palette
    // came out `#bfbac6`.
    const at = paletteFrameAt(steps, totalFrames, fps)

    expect(at).toBeGreaterThan(0)
    expect(textAt(at)).toBeGreaterThan(textAt(0))
  })

  it('picks the fullest frame in the whole animation, not the first full one', () => {
    // The banner types, deletes and types again, so the longest line is not
    // necessarily in the first stanza.
    const at = paletteFrameAt(steps, totalFrames, fps)

    const longest = Math.max(
      ...Array.from({ length: totalFrames }, (_, frame) => textAt((frame / fps) * 1000)),
    )

    expect(textAt(at)).toBe(longest)
  })
})

describe('the stored budget', () => {
  it('defaults to a size a README will tolerate', () => {
    expect(getDefaultConfig().gif.budget).toBe(DEFAULT_BUDGET_BYTES)
    expect(resolveBannerConfig(null).gif.budget).toBe(DEFAULT_BUDGET_BYTES)
  })

  it('keeps null, which is what hands control to the compression settings', () => {
    // Not merely "absent" — a null here is the author having chosen to tune by
    // hand, so it must survive the round trip rather than fall back.
    expect(resolveBannerConfig({ gif: { budget: null } }).gif.budget).toBeNull()
  })

  it('clamps a budget nothing could hit, and ignores one that is not a number', () => {
    expect(resolveBannerConfig({ gif: { budget: 12 } }).gif.budget).toBe(64 * 1024)
    expect(resolveBannerConfig({ gif: { budget: 1e12 } }).gif.budget).toBe(32 * 1024 * 1024)
    expect(resolveBannerConfig({ gif: { budget: 'small' } }).gif.budget).toBe(
      DEFAULT_BUDGET_BYTES,
    )
  })

  it('leaves the hand-tuned settings alone when a budget is set', () => {
    // They are what the author goes back to on switching to BY HAND, so a
    // budget must not overwrite them.
    const config = resolveBannerConfig({
      gif: { budget: DEFAULT_BUDGET_BYTES, compression: { lossy: 90, colors: 64 } },
    })

    expect(config.gif.compression.lossy).toBe(90)
    expect(config.gif.compression.colors).toBe(64)
  })
})

describe('buildCommand', () => {
  it('omits lossy and colours rather than passing their neutral values', () => {
    // `--lossy=0` is not the same as no flag to gifsicle, and `--colors 256`
    // still forces a palette rebuild.
    const command = buildCommand({
      enabled: true,
      lossy: 0,
      optimizationLevel: 2,
      colors: null,
    })

    expect(command).toContain('-O2')
    expect(command).not.toContain('--lossy')
    expect(command).not.toContain('--colors')
  })

  it('passes what the budget ladder asks for', () => {
    const command = buildCommand({
      enabled: true,
      lossy: 100,
      optimizationLevel: 3,
      colors: 64,
    })

    expect(command).toContain('-O3')
    expect(command).toContain('--lossy=100')
    expect(command).toContain('--colors 64')
  })

  it('writes to the path the compressor reads back', () => {
    const command = buildCommand(getDefaultCompressionSettings())

    expect(command).toContain('input.gif')
    expect(command).toContain('-o /out/compressed.gif')
  })
})
