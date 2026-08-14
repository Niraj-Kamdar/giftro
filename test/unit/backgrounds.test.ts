import { describe, expect, it, vi } from 'vitest'
import { BACKGROUND_TYPES, STYLES, createPainter, isBackgroundType } from '../../src/lib/backgrounds'
import { fade, knob, pick, type Options } from '../../src/lib/backgrounds/types'
import { getDefaultConfig } from '../../src/lib/animationEngine'

const options = (overrides: Partial<Options> = {}): Options => ({
  colors: ['#9b5de5'],
  backdrop: '#0a0a0a',
  density: 50,
  speed: 50,
  scale: 50,
  width: 600,
  height: 200,
  ...overrides,
})

/**
 * A canvas context that records nothing but answers every call, so a style can
 * be driven to completion in node. The point is not what it draws — it is that
 * a style survives its own extremes without throwing.
 */
function stubContext() {
  const gradient = { addColorStop: vi.fn() }
  return new Proxy(
    {
      createLinearGradient: () => gradient,
      createRadialGradient: () => gradient,
      measureText: () => ({ width: 0 }),
    } as Record<string, unknown>,
    {
      get: (target, key) => target[key as string] ?? vi.fn(),
      set: () => true,
    },
  ) as unknown as CanvasRenderingContext2D
}

describe('STYLES', () => {
  it('keeps the keys `banner_config` already stores', () => {
    // These strings are on disk. Renaming one silently resets every banner
    // using it back to the default style.
    expect(BACKGROUND_TYPES).toContain('particle')
    expect(BACKGROUND_TYPES).toContain('matrix')
    expect(BACKGROUND_TYPES).toContain('gameoflife')
    expect(BACKGROUND_TYPES).toContain('plain')
  })

  it('gives every style a label for the picker', () => {
    for (const [id, style] of Object.entries(STYLES)) {
      expect(style.label, id).toMatch(/^[A-Z]+$/)
    }
  })

  it('paints and steps every style without throwing', () => {
    for (const type of BACKGROUND_TYPES) {
      const painter = createPainter({ ...options(), type })
      expect(() => {
        for (let frame = 0; frame < 5; frame++) {
          painter.step()
          painter.paint(stubContext())
        }
      }, type).not.toThrow()
    }
  })

  it('survives both ends of every knob', () => {
    // A knob at 0 is the case that divides by zero or asks for an empty field;
    // 100 is the one that allocates. Both are one drag away in the editor.
    for (const type of BACKGROUND_TYPES) {
      for (const value of [0, 100]) {
        const painter = createPainter({
          ...options({ density: value, speed: value, scale: value }),
          type,
        })
        expect(() => {
          painter.step()
          painter.paint(stubContext())
        }, `${type} @ ${value}`).not.toThrow()
      }
    }
  })

  it('takes a palette of any length, since the editor lets you add and remove', () => {
    for (const type of BACKGROUND_TYPES) {
      for (const colors of [['#ffffff'], ['#ffffff', '#000000', '#ff0000', '#00ff00', '#0000ff']]) {
        const painter = createPainter({ ...options({ colors }), type })
        expect(() => {
          painter.step()
          painter.paint(stubContext())
        }, `${type} × ${colors.length}`).not.toThrow()
      }
    }
  })

  it('recognises its own keys and nothing else', () => {
    expect(isBackgroundType('matrix')).toBe(true)
    expect(isBackgroundType('gameoflife')).toBe(true)
    expect(isBackgroundType('nonesuch')).toBe(false)
    expect(isBackgroundType(undefined)).toBe(false)
  })

  it('is the set the default config picks from', () => {
    expect(isBackgroundType(getDefaultConfig().background.type)).toBe(true)
  })
})

describe('knob', () => {
  it('maps 0-100 onto the range a style asked for', () => {
    expect(knob(0, 4, 20)).toBe(4)
    expect(knob(100, 4, 20)).toBe(20)
    expect(knob(50, 0, 10)).toBe(5)
  })

  it('maps an inverted range, which is how speed becomes a frame gate', () => {
    expect(knob(100, 14, 1)).toBe(1)
    expect(knob(0, 14, 1)).toBe(14)
  })

  it('clamps, so a config from a hand-edited row cannot escape the range', () => {
    expect(knob(-50, 4, 20)).toBe(4)
    expect(knob(500, 4, 20)).toBe(20)
  })
})

describe('pick', () => {
  it('cycles, so a style may ask for more colours than were chosen', () => {
    const colors = ['#a', '#b']
    expect(pick(colors, 0)).toBe('#a')
    expect(pick(colors, 2)).toBe('#a')
    expect(pick(colors, 3)).toBe('#b')
  })

  it('handles a negative index rather than returning undefined', () => {
    // Life indexes by `age - 1`, and a cell one generation old with an empty
    // palette would reach here with -1 rather than crash inside a draw call.
    expect(pick(['#a', '#b'], -1)).toBe('#b')
  })
})

describe('fade', () => {
  it('appends an alpha channel canvas will accept', () => {
    expect(fade('#9b5de5', 1)).toBe('#9b5de5ff')
    expect(fade('#9b5de5', 0)).toBe('#9b5de500')
  })

  it('pads to two digits, or the whole colour string is malformed', () => {
    expect(fade('#000000', 0.02)).toBe('#00000005')
  })

  it('clamps out-of-range opacity instead of emitting a longer string', () => {
    expect(fade('#ffffff', 4)).toBe('#ffffffff')
    expect(fade('#ffffff', -1)).toBe('#ffffff00')
  })
})
