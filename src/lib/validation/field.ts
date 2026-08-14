/**
 * Small reader for JSON request bodies.
 *
 * Every accessor returns `undefined` when the key is absent OR when it is
 * present but invalid (in which case an error is recorded). Callers pair it
 * with `assign`, which skips `undefined` — so a PATCH body naturally updates
 * only the keys it actually supplied, and `null` stays distinguishable from
 * "not supplied" for the columns that are allowed to be cleared.
 */

import { cleanText } from './text'

export type FieldError = { field: string; reason: string }

export type Validated<T> = { ok: true; value: T } | { ok: false; errors: FieldError[] }

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Copies `value` onto `target` unless it is `undefined`. */
export function assign<T extends object, K extends keyof T>(
  target: T,
  key: K,
  value: T[K] | undefined,
): void {
  if (value !== undefined) target[key] = value
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export class FieldReader {
  readonly errors: FieldError[] = []
  private readonly body: Record<string, unknown>

  constructor(body: unknown) {
    if (isRecord(body)) {
      this.body = body
    } else {
      this.body = {}
      this.errors.push({ field: '_body', reason: 'EXPECTED_OBJECT' })
    }
  }

  has(field: string): boolean {
    return field in this.body
  }

  get ok(): boolean {
    return this.errors.length === 0
  }

  private reject(field: string, reason: string): undefined {
    this.errors.push({ field, reason })
    return undefined
  }

  /** Required-shaped string: cleaned, non-empty, length-capped. */
  text(field: string, max: number): string | undefined {
    if (!this.has(field)) return undefined
    const raw = this.body[field]
    if (typeof raw !== 'string') return this.reject(field, 'EXPECTED_STRING')

    // Cleaned before it is measured, so the cap counts characters that draw
    // rather than however many zero-width ones were padded in around them.
    const value = cleanText(raw)
    if (value.length === 0) return this.reject(field, 'EMPTY')
    if (value.length > max) return this.reject(field, 'TOO_LONG')
    return value
  }

  /** Same as `text`, but `null` and `''` both mean "clear this column". */
  nullableText(field: string, max: number): string | null | undefined {
    if (!this.has(field)) return undefined
    if (this.body[field] === null) return null

    const raw = this.body[field]
    if (typeof raw !== 'string') return this.reject(field, 'EXPECTED_STRING')

    const value = cleanText(raw)
    if (value.length === 0) return null
    if (value.length > max) return this.reject(field, 'TOO_LONG')
    return value
  }

  enum<T extends string>(field: string, allowed: readonly T[]): T | undefined {
    if (!this.has(field)) return undefined
    const raw = this.body[field]
    if (typeof raw !== 'string') return this.reject(field, 'EXPECTED_STRING')
    if (!(allowed as readonly string[]).includes(raw)) {
      return this.reject(field, 'NOT_ALLOWED')
    }
    return raw as T
  }

  int(field: string, min: number, max: number): number | undefined {
    if (!this.has(field)) return undefined
    const raw = this.body[field]
    if (typeof raw !== 'number' || !Number.isInteger(raw)) {
      return this.reject(field, 'EXPECTED_INTEGER')
    }
    if (raw < min || raw > max) return this.reject(field, 'OUT_OF_RANGE')
    return raw
  }

  nullableInt(field: string, min: number, max: number): number | null | undefined {
    if (this.has(field) && this.body[field] === null) return null
    return this.int(field, min, max)
  }

  bool(field: string): boolean | undefined {
    if (!this.has(field)) return undefined
    const raw = this.body[field]
    if (typeof raw !== 'boolean') return this.reject(field, 'EXPECTED_BOOLEAN')
    return raw
  }

  /** Calendar date only — the schema stores `YYYY-MM-DD`, never a timestamp. */
  isoDate(field: string): string | undefined {
    const value = this.text(field, 10)
    if (value === undefined) return undefined
    if (!ISO_DATE.test(value) || Number.isNaN(Date.parse(value))) {
      return this.reject(field, 'EXPECTED_ISO_DATE')
    }
    return value
  }

  nullableIsoDate(field: string): string | null | undefined {
    if (this.has(field) && this.body[field] === null) return null
    return this.isoDate(field)
  }

  stringArray(field: string, maxItems: number, maxLength: number): string[] | undefined {
    if (!this.has(field)) return undefined
    const raw = this.body[field]
    if (!Array.isArray(raw)) return this.reject(field, 'EXPECTED_ARRAY')
    if (raw.length > maxItems) return this.reject(field, 'TOO_MANY_ITEMS')

    const value: string[] = []
    for (const entry of raw) {
      if (typeof entry !== 'string') return this.reject(field, 'EXPECTED_STRING_ITEMS')
      const trimmed = cleanText(entry)
      if (trimmed.length === 0) continue
      if (trimmed.length > maxLength) return this.reject(field, 'ITEM_TOO_LONG')
      value.push(trimmed)
    }
    return value
  }

  /**
   * Opaque JSON blob, size-capped. Used for the banner's AnimationConfig, whose
   * shape belongs to the animation engine rather than to this API — validating
   * it here would duplicate that contract in a place that cannot keep up with it.
   */
  jsonObject(field: string, maxBytes: number): Record<string, unknown> | null | undefined {
    if (!this.has(field)) return undefined
    if (this.body[field] === null) return null

    const raw = this.body[field]
    if (!isRecord(raw)) return this.reject(field, 'EXPECTED_OBJECT')
    if (JSON.stringify(raw).length > maxBytes) return this.reject(field, 'TOO_LARGE')
    return raw
  }
}
