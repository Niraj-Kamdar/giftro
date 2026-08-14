import { describe, expect, it, vi } from 'vitest'
import { BACKGROUND_TYPES, STYLES, createPainter, isBackgroundType } from '../../src/lib/backgrounds'
import { fade, knob, pick, stepsBy, type Options } from '../../src/lib/backgrounds/types'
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
function stubContext(painted?: string[]) {
  const gradient = { addColorStop: (_stop: number, color: string) => painted?.push(color) }
  return new Proxy(
    {
      createLinearGradient: () => gradient,
      createRadialGradient: () => gradient,
      measureText: () => ({ width: 0 }),
    } as Record<string, unknown>,
    {
      get: (target, key) => target[key as string] ?? vi.fn(),
      set: (_target, key, value) => {
        if (typeof value === 'string' && (key === 'fillStyle' || key === 'strokeStyle')) {
          painted?.push(value)
        }
        return true
      },
    },
  ) as unknown as CanvasRenderingContext2D
}

/**
 * A context that records every drawing call and style assignment in order, so
 * two frames can be compared for being the same picture rather than merely for
 * using the same colours.
 */
function traceContext(log: string[]) {
  const gradient = {
    addColorStop: (stop: number, color: string) => log.push(`stop(${stop},${color})`),
  }
  return new Proxy({} as Record<string, unknown>, {
    get: (_target, key) => {
      const name = String(key)
      if (name === 'measureText') return () => ({ width: 0 })
      if (name === 'createLinearGradient' || name === 'createRadialGradient') {
        return (...args: unknown[]) => {
          log.push(`${name}(${args.join()})`)
          return gradient
        }
      }
      return (...args: unknown[]) => log.push(`${name}(${args.join()})`)
    },
    set: (_target, key, value) => {
      log.push(`${String(key)}=${String(value)}`)
      return true
    },
  }) as unknown as CanvasRenderingContext2D
}

/**
 * A seeded generator standing in for `Math.random`, so a style that seeds a
 * grid or scatters a field runs the same way on every test run.
 */
function seedRandom(seed = 1) {
  let state = seed
  return vi.spyOn(Math, 'random').mockImplementation(() => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  })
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

  it('holds every style completely still at speed 0', () => {
    // The export leans on this. gifsicle shrinks a frame to the rectangle that
    // changed since the one before, so a background that moves *at all* leaves
    // every frame a full keyframe and the file measured in megabytes. Still has
    // to mean identical, not nearly identical — a matrix rain that has stopped
    // falling but still swaps a glyph now and then is not still.
    const random = seedRandom()

    for (const type of BACKGROUND_TYPES) {
      const painter = createPainter({ ...options({ speed: 0 }), type })

      const first: string[] = []
      painter.paint(traceContext(first))

      for (let frame = 0; frame < 10; frame++) painter.step()

      const later: string[] = []
      painter.paint(traceContext(later))

      expect(later, type).toEqual(first)
    }

    random.mockRestore()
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

describe('the palette', () => {
  const RED = '#ff0000'
  const BLUE = '#0000ff'

  /** Every colour a style assigned over one painted frame. */
  const painted = (type: (typeof BACKGROUND_TYPES)[number], colors: string[], frames = 1) => {
    const seen: string[] = []
    const painter = createPainter({ ...options({ colors, speed: 100 }), type })
    for (let i = 0; i < frames; i++) painter.step()
    painter.paint(stubContext(seen))
    return seen.join(' ').toLowerCase()
  }

  it('colours Life by how long a cell has survived', () => {
    // The whole reason the grid stores an age rather than a boolean: three
    // distinct age bands are on the board at once. A boolean grid could only
    // ever paint the first colour, whatever the palette.
    const random = seedRandom()

    const GREEN = '#00ff00'
    const board = painted('gameoflife', [RED, BLUE, GREEN], 0)

    expect(board).toContain(RED)
    expect(board).toContain(BLUE)
    expect(board).toContain(GREEN)

    random.mockRestore()
  })

  it('never opens Life on the soup it was seeded from', () => {
    // Generation zero is the densest and least interesting board there is —
    // a random field with no structure in it yet — so it is settled before
    // anything is drawn. Survivors on the first painted frame are the proof.
    const random = seedRandom()

    expect(painted('gameoflife', [RED, BLUE], 0)).toContain(BLUE)

    random.mockRestore()
  })

  it('spreads the palette across every style that draws many of something', () => {
    const random = seedRandom()

    for (const type of BACKGROUND_TYPES) {
      const seen = painted(type, [RED, BLUE], 6)
      expect(seen, `${type} never used the first colour`).toContain(RED)
      expect(seen, `${type} ignored the second colour`).toContain(BLUE)
    }

    random.mockRestore()
  })

  it('leaves a one-colour banner looking like the version that took one colour', () => {
    const random = seedRandom()

    for (const type of BACKGROUND_TYPES) {
      const seen = painted(type, [RED], 6)
      expect(seen, `${type} painted something outside its palette`).not.toContain(BLUE)
    }

    random.mockRestore()
  })
})

describe('stepsBy', () => {
  it('gives the same motion at any frame rate, which is the whole point', () => {
    // A background used to be stepped once per rendered frame, so the frame
    // rate was a second, hidden speed control: the same banner exported at 5fps
    // played every style at a third of the speed the 15fps preview showed. What
    // a viewer sees has to depend on the elapsed time and nothing else.
    const at = (fps: number, seconds: number) => stepsBy((Math.round(seconds * fps) / fps) * 1000)

    for (const seconds of [1, 2, 4]) {
      expect(at(5, seconds), `${seconds}s`).toBe(at(20, seconds))
      expect(at(12, seconds), `${seconds}s`).toBe(at(20, seconds))
    }
  })

  it('starts at zero and never runs backwards', () => {
    expect(stepsBy(0)).toBe(0)

    let last = 0
    for (let ms = 0; ms < 3000; ms += 40) {
      const now = stepsBy(ms)
      expect(now).toBeGreaterThanOrEqual(last)
      last = now
    }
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
