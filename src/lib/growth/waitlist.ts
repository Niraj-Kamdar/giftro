/**
 * F-114: the launch waitlist.
 *
 * One contact per row -- an email or a wallet -- and nothing else about the
 * person. No IP is stored, no user agent, no session: the same rule as
 * feedback, and for the same reason. The rate limit is the only abuse control,
 * and it holds its counters in the SESSION KV namespace under its own prefix
 * rather than in a table, so a flood cannot grow the thing it is flooding.
 *
 * Nothing here sends email. The row is the whole feature until a sender
 * exists, and the page says so.
 */

import { apiError } from '../api/http'
import type { KvLike } from '../security/kv'
import { clientKey } from '../security/rateLimit'
import { isUniqueViolation } from '../db/profile'
import type { FieldError } from '../validation/field'

export const MAX_CONTACT_LENGTH = 320
export const MAX_WAITLIST_NOTE = 280

/** 5 per hour per client: a person retrying a typo is fine, a script is not. */
export const WAITLIST_RATE_LIMIT = { limit: 5, windowSeconds: 3600 } as const

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
/** Base58, 32–44 chars: the same shape a Solana address has. */
const WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

export function isEmail(value: string): boolean {
  return value.length <= 254 && EMAIL.test(value)
}

export function isWalletAddress(value: string): boolean {
  return WALLET.test(value)
}

export type WaitlistContact =
  | { email: string; wallet: null }
  | { email: null; wallet: string }

export type WaitlistParse =
  | { ok: true; value: WaitlistContact & { note: string | null } }
  | { ok: false; errors: FieldError[] }

/**
 * One field, classified: something with an `@` is an email, everything else is
 * tried as a wallet. Both are normalised (trim; email lowercased) before the
 * shape check, so a pasted address with spaces still works.
 *
 * Deliberately strict about "which one": a mistyped wallet is not silently
 * stored as an email, and vice versa.
 */
export function parseWaitlistBody(value: unknown): WaitlistParse {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, errors: [{ field: 'contact', reason: 'REQUIRED' }] }
  }

  const source = value as Record<string, unknown>
  if (typeof source.contact !== 'string') {
    return { ok: false, errors: [{ field: 'contact', reason: 'REQUIRED' }] }
  }

  const contact = source.contact.trim()
  if (!contact) return { ok: false, errors: [{ field: 'contact', reason: 'REQUIRED' }] }
  if (contact.length > MAX_CONTACT_LENGTH) {
    return { ok: false, errors: [{ field: 'contact', reason: 'TOO_LONG' }] }
  }

  let parsed: WaitlistContact
  if (contact.includes('@')) {
    const email = contact.toLowerCase()
    if (!isEmail(email)) return { ok: false, errors: [{ field: 'contact', reason: 'INVALID' }] }
    parsed = { email, wallet: null }
  } else {
    if (!isWalletAddress(contact)) {
      return { ok: false, errors: [{ field: 'contact', reason: 'INVALID' }] }
    }
    parsed = { email: null, wallet: contact }
  }

  let note: string | null = null
  if (source.note !== undefined && source.note !== null) {
    if (typeof source.note !== 'string') {
      return { ok: false, errors: [{ field: 'note', reason: 'EXPECTED_STRING' }] }
    }
    const trimmed = source.note.trim()
    if (trimmed.length > MAX_WAITLIST_NOTE) {
      return { ok: false, errors: [{ field: 'note', reason: 'TOO_LONG' }] }
    }
    note = trimmed || null
  }

  return { ok: true, value: { ...parsed, note } }
}

/**
 * The waitlist's own fixed-window limiter.
 *
 * The shared limiter's policy table lives in security/rateLimit.ts, which this
 * feature does not own; the KV mechanics are simple enough to keep here, and
 * they fail open for the same reason that one does -- a KV outage must not
 * close the waitlist.
 */
export async function enforceWaitlistRateLimit(
  store: KvLike,
  request: Request,
  now = Date.now(),
): Promise<Response | null> {
  const windowMs = WAITLIST_RATE_LIMIT.windowSeconds * 1000
  const windowStart = Math.floor(now / windowMs) * windowMs
  const retryAfter = Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000))
  const key = `rate-limit:waitlist:${clientKey(request)}:${windowStart}`

  try {
    const raw = await store.get(key)
    const count = raw === null ? 0 : Number(raw)
    const used = Number.isInteger(count) && count >= 0 ? count : 0
    if (used >= WAITLIST_RATE_LIMIT.limit) {
      return apiError(
        429,
        'RATE_LIMITED',
        'Too many waitlist attempts from this client. Try again later.',
        undefined,
        { 'retry-after': String(retryAfter) },
      )
    }
    await store.put(key, String(used + 1), { expirationTtl: Math.max(60, retryAfter) })
    return null
  } catch {
    // Fail open: the limiter is abuse protection, not a gate.
    return null
  }
}

export type WaitlistEntry = {
  id: string
  email: string | null
  wallet: string | null
  note: string | null
  createdAt: string
}

type WaitlistRow = {
  id: string
  email: string | null
  wallet: string | null
  note: string | null
  created_at: string
}

const toEntry = (row: WaitlistRow): WaitlistEntry => ({
  id: row.id,
  email: row.email,
  wallet: row.wallet,
  note: row.note,
  createdAt: row.created_at,
})

/**
 * Inserts, or reports a duplicate. The answer to the person is the same either
 * way (the API does that), so this shape is only for the caller and tests.
 */
export async function insertWaitlist(
  db: D1Database,
  entry: Omit<WaitlistEntry, 'createdAt'> & { createdAt: string },
): Promise<{ duplicate: boolean }> {
  try {
    await db
      .prepare('INSERT INTO waitlist (id, email, wallet, note, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(entry.id, entry.email, entry.wallet, entry.note, entry.createdAt)
      .run()
    return { duplicate: false }
  } catch (error) {
    if (isUniqueViolation(error)) return { duplicate: true }
    throw error
  }
}

export async function listWaitlist(db: D1Database, limit = 500): Promise<WaitlistEntry[]> {
  const { results } = await db
    .prepare(
      `SELECT id, email, wallet, note, created_at FROM waitlist
        ORDER BY created_at DESC LIMIT ?`,
    )
    .bind(Math.min(1000, Math.max(1, limit)))
    .all<WaitlistRow>()
  return results.map(toEntry)
}

export async function countWaitlist(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM waitlist').first<{ n: number }>()
  return row?.n ?? 0
}
