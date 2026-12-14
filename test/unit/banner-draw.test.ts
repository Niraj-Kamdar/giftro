/**
 * The draw safety net.
 *
 * `banner_config` is opaque JSON by design, so a hand-written, half-migrated or
 * plain corrupt row reaches the renderer. `resolveBannerConfig` is what turns
 * it into something drawable; this test takes the whole path -- stored value →
 * resolved config → animation steps → frame → canvas draw -- because a guard
 * that only holds in the resolver but not in the draw call is no guard at all.
 */

import { describe, expect, it } from 'vitest'
import { generateAnimationSteps, interpolateFrameAtTime } from '../../src/lib/animationEngine'
import { renderFrame } from '../../src/lib/canvasRenderer'
import { resolveBannerConfig } from '../../src/lib/sheet/banner'

/** Records nothing; it only has to have every member the renderer touches. */
function fakeContext() {
  return {
    fillStyle: '',
    strokeStyle: '',
    font: '',
    textAlign: '',
    textBaseline: '',
    shadowColor: '',
    shadowBlur: 0,
    lineWidth: 1,
    lineCap: '',
    lineJoin: '',
    save() {},
    restore() {},
    translate() {},
    scale() {},
    beginPath() {},
    roundRect() {},
    fill() {},
    stroke() {},
    fillRect() {},
    fillText() {},
    measureText: (text: string) => ({ width: text.length * 8 }),
  }
}

/**
 * Each entry is a shape a real column can hold: NULL, a JSON scalar where an
 * object was expected, wrong types at every depth, and numbers that would be
 * NaN or Infinity if a JSON parse of `1e999` produced them.
 */
const MALFORMED: unknown[] = [
  null,
  [],
  'nonsense',
  42,
  { font: 'big', background: { colors: [] }, socials: 'x' },
  {
    font: { size: Number.NaN, color: 'not-a-color', family: 'comic', bold: 'yes' },
    background: { type: 'fireworks', width: -1, height: 0, colors: [null, 42, '#fff'] },
  },
  {
    gif: { fps: Infinity, playbackSpeed: 99, budget: 'huge', compression: { colors: 'many', optimizationLevel: 9 } },
  },
  { socials: [{ type: 'GITHUB', handle: 42 }, { type: 'X', handle: 'ok' }, null] },
  JSON.parse('{"font":{"color":{"$gt":""}},"background":{"colors":{"length":2}}}'),
]

describe('a malformed banner_config cannot throw inside the draw call', () => {
  it.each(MALFORMED.map((stored, index) => [index, stored] as const))(
    'case %i resolves, animates and renders',
    (_index, stored) => {
      const config = resolveBannerConfig(stored)
      const steps = generateAnimationSteps(config)
      const ctx = fakeContext() as unknown as CanvasRenderingContext2D
      const options = {
        width: config.background.width,
        height: config.background.height,
        font: config.font,
        accent: config.background.colors[0],
      }

      // Several points in the loop: mid-type, mid-delete and a pause, so the
      // frame state varies rather than all landing on the first step.
      for (const time of [0, 250, 1_000, 5_000, 20_000]) {
        const frame = interpolateFrameAtTime(steps, time)
        expect(() => renderFrame(ctx, frame, null, options)).not.toThrow()
      }
    },
  )
})
