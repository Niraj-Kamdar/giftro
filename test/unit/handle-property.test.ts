import { describe, expect, it } from 'vitest'
import {
  HANDLE_MAX_LENGTH,
  HANDLE_MIN_LENGTH,
  normalizeHandle,
  RESERVED_HANDLES,
  validateHandle,
  type HandleRejection,
} from '../../src/lib/validation/handle'

/**
 * Property tests for the handle rules, with a hand-rolled generator: there is
 * no property-testing dependency and this does not justify adding one.
 *
 * The PRNG is seeded and deterministic, so a failure is reproducible from the
 * seed rather than being "some random string, one run in fifty".
 */
function mulberry32(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Deliberately awkward: case, separators, whitespace, lookalikes, invisibles. */
const CHARS = [
  ...'abczN09-_./@',
  ' ',
  '\t',
  '\n',
  'ｎ',
  'ｉ',
  '𝐍',
  '𝗂',
  'а', // Cyrillic a: NFKC does not fold it, so the charset check must
  '😀',
  '\u200B',
] as const

const SAMPLES = 300

function randomString(rand: () => number, chars: readonly string[], maxLength = 40): string {
  const length = Math.floor(rand() * (maxLength + 1))
  let value = ''
  for (let i = 0; i < length; i++) value += chars[Math.floor(rand() * chars.length)]
  return value
}

/** Runs `assert` over deterministic samples, naming the input when it fails. */
function forEachSample(assert: (value: string) => void, seed = 0x5eed): void {
  const rand = mulberry32(seed)
  for (let i = 0; i < SAMPLES; i++) assert(randomString(rand, CHARS))
}

const ASCII = [...'abczN09-_./@ \t\n'] as const

function randomAscii(rand: () => number): string {
  return randomString(rand, ASCII)
}

/** The half-width form of ASCII, as a typist with a CJK keyboard produces. */
function fullwidth(value: string): string {
  return Array.from(value)
    .map((char) => {
      const code = char.codePointAt(0) ?? 0
      if (code === 0x20) return '\u3000'
      if (code >= 0x21 && code <= 0x7e) return String.fromCodePoint(code + 0xfee0)
      return char
    })
    .join('')
}

const REJECTIONS: HandleRejection[] = [
  'TOO_SHORT',
  'TOO_LONG',
  'CHARSET',
  'EDGE_HYPHEN',
  'RESERVED',
]

describe('normalizeHandle properties', () => {
  it('is idempotent', () => {
    forEachSample((value) => {
      const once = normalizeHandle(value)
      expect(normalizeHandle(once), value).toBe(once)
    })
  })

  it('is exactly NFKC, trim and lowercase', () => {
    forEachSample((value) => {
      expect(normalizeHandle(value), value).toBe(value.normalize('NFKC').trim().toLowerCase())
    })
  })

  it('is unchanged by NFKC, so folding twice is folding once', () => {
    forEachSample((value) => {
      expect(normalizeHandle(value.normalize('NFKC')), value).toBe(normalizeHandle(value))
    })
  })

  it('ignores surrounding whitespace', () => {
    forEachSample((value) => {
      expect(normalizeHandle(` \t${value}\n `), value).toBe(normalizeHandle(value))
    })
  })
})

describe('validateHandle properties', () => {
  it('accepts only handles that satisfy every rule', () => {
    forEachSample((value) => {
      const result = validateHandle(value)
      if (!result.ok) return

      expect(result.handle, value).toBe(normalizeHandle(value))
      expect(result.handle, value).toMatch(/^[a-z0-9-]+$/)
      expect(result.handle.length, value).toBeGreaterThanOrEqual(HANDLE_MIN_LENGTH)
      expect(result.handle.length, value).toBeLessThanOrEqual(HANDLE_MAX_LENGTH)
      expect(result.handle.startsWith('-') || result.handle.endsWith('-'), value).toBe(false)
      expect(RESERVED_HANDLES.has(result.handle), value).toBe(false)
    })
  })

  it('decides exactly by the rules when nothing else is wrong', () => {
    forEachSample((value) => {
      const handle = normalizeHandle(value)
      if (!/^[a-z0-9-]+$/.test(handle)) return
      if (handle.length < HANDLE_MIN_LENGTH || handle.length > HANDLE_MAX_LENGTH) return
      if (RESERVED_HANDLES.has(handle)) return

      const edge = handle.startsWith('-') || handle.endsWith('-')
      expect(validateHandle(value), value).toEqual(
        edge ? { ok: false, reason: 'EDGE_HYPHEN' } : { ok: true, handle },
      )
    })
  })

  it('reports the first rule that failed, never a later one', () => {
    forEachSample((value) => {
      const result = validateHandle(value)
      if (result.ok) return

      const handle = normalizeHandle(value)
      expect(REJECTIONS, value).toContain(result.reason)

      switch (result.reason) {
        case 'TOO_SHORT':
          expect(handle.length, value).toBeLessThan(HANDLE_MIN_LENGTH)
          break
        case 'TOO_LONG':
          expect(handle.length, value).toBeGreaterThan(HANDLE_MAX_LENGTH)
          break
        case 'CHARSET':
          expect(handle, value).not.toMatch(/^[a-z0-9-]+$/)
          break
        case 'EDGE_HYPHEN':
          expect(handle, value).toMatch(/^[a-z0-9-]+$/)
          expect(handle.startsWith('-') || handle.endsWith('-'), value).toBe(true)
          break
        case 'RESERVED':
          expect(RESERVED_HANDLES.has(handle), value).toBe(true)
          break
      }
    })
  })

  it('is indifferent to surrounding whitespace', () => {
    forEachSample((value) => {
      expect(validateHandle(` \t${value}\n `), value).toEqual(validateHandle(value))
    })
  })

  it('is indifferent to ASCII case', () => {
    const rand = mulberry32(0xc0ffee)
    for (let i = 0; i < SAMPLES; i++) {
      const value = randomAscii(rand)
      expect(validateHandle(value.toUpperCase()), value).toEqual(validateHandle(value))
    }
  })

  it('reads fullwidth text as its ASCII original', () => {
    const rand = mulberry32(0xf00d)
    for (let i = 0; i < SAMPLES; i++) {
      const value = randomAscii(rand)
      expect(validateHandle(fullwidth(value)), value).toEqual(validateHandle(value))
    }
  })

  it('refuses every reserved word in any casing', () => {
    for (const word of RESERVED_HANDLES) {
      expect(validateHandle(word).ok, word).toBe(false)
      expect(validateHandle(word.toUpperCase()).ok, word).toBe(false)
    }
  })

  it('accepts exactly the lengths inside the bounds', () => {
    for (let length = 0; length <= HANDLE_MAX_LENGTH + 8; length++) {
      const value = 'a'.repeat(length)
      const result = validateHandle(value)

      if (length < HANDLE_MIN_LENGTH) expect(result).toEqual({ ok: false, reason: 'TOO_SHORT' })
      else if (length > HANDLE_MAX_LENGTH) expect(result).toEqual({ ok: false, reason: 'TOO_LONG' })
      else expect(result).toEqual({ ok: true, handle: value })
    }
  })
})
