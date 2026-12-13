// The banner's backing store is sized from its CSS box, not its logical size,
// and the device ratio is capped. Both halves matter: uncapped, a 3x phone
// renders 9 device pixels for every CSS pixel; uncoupled from the box, a
// retina display is upscaled from the banner's configured resolution.

import { describe, expect, it } from 'vitest'
import { canvasBackingSize, MAX_CANVAS_DPR } from '../../src/hooks/useBannerCanvas'

describe('canvasBackingSize', () => {
  it('is the CSS box at 1x when the display has no ratio', () => {
    expect(canvasBackingSize(358, 90, 1)).toEqual({ width: 358, height: 90, ratio: 1 })
  })

  it('doubles the resolution on a retina display', () => {
    expect(canvasBackingSize(358, 90, 2)).toEqual({ width: 716, height: 180, ratio: 2 })
  })

  it('caps a 3x phone at 2x, where the extra pixels stop being visible', () => {
    const capped = canvasBackingSize(358, 90, 3)
    expect(capped).toEqual({ width: 716, height: 180, ratio: MAX_CANVAS_DPR })

    const pixels = (size: { width: number; height: number }) => size.width * size.height
    // 9/4 of the work for a difference nobody can see at banner size.
    expect(pixels(capped)).toBe((pixels(canvasBackingSize(358, 90, 2))))
    expect(pixels(canvasBackingSize(358, 90, 3))).toBeLessThan(
      pixels({ width: 358 * 3, height: 90 * 3 }),
    )
  })

  it('never produces a zero-sized canvas from a fractional box', () => {
    expect(canvasBackingSize(0.4, 0.4, 1)).toEqual({ width: 1, height: 1, ratio: 1 })
  })

  it('treats a missing or broken ratio as 1', () => {
    expect(canvasBackingSize(10, 10, 0).ratio).toBe(1)
    expect(canvasBackingSize(10, 10, Number.NaN).ratio).toBe(1)
  })
})
