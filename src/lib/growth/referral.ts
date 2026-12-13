/**
 * F-103: referral attribution.
 *
 * The flow is deliberately three small steps with no accounts and no rewards:
 *
 * 1. `/ref/<code>` resolves the code to a profile, sets a short-lived
 *    attribution cookie and redirects to that sheet.
 * 2. Creating a profile reads the cookie once and writes `referred_by` on the
 *    new row -- after the row exists, because the edge points at a profile.
 * 3. The owner can read back the code and how many profiles it brought in.
 *
 * What is stored is the profile link and nothing else: no IP, no user agent,
 * no wallet of the invited person beyond the profile's own owner, and no
 * reward ledger. The cookie is bounded, host-only and httpOnly so it is never
 * readable from the sheet's own JavaScript.
 */

import { serializeCookie } from '../auth/session'
import { isUniqueViolation } from '../db/profile'
import { isValidCode, normalizeCode, randomCode } from './codes'

export const REFERRAL_COOKIE = 'giftro_ref'

/**
 * A bounded attribution window, not a tracking cookie: long enough that
 * clicking an invite and finishing onboarding the next day still counts,
 * short enough that it is gone from the browser a week later whether or not
 * it was used.
 */
export const REFERRAL_COOKIE_MAX_AGE = 60 * 60 * 24 * 7

/** The Set-Cookie value for a successful /ref/<code> visit. */
export function referralCookie(code: string, secure: boolean): string {
  return serializeCookie(REFERRAL_COOKIE, code, {
    maxAge: REFERRAL_COOKIE_MAX_AGE,
    httpOnly: true,
    sameSite: 'Lax',
    secure,
  })
}

/** One named cookie out of a Cookie header, or null. Malformed input is a miss. */
export function readCookie(header: string | null, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const trimmed = part.trim()
    const equals = trimmed.indexOf('=')
    if (equals <= 0) continue
    if (trimmed.slice(0, equals) !== name) continue
    try {
      return decodeURIComponent(trimmed.slice(equals + 1))
    } catch {
      return null
    }
  }
  return null
}

/** The attribution cookie on a request, normalised and validated. */
export function readReferralCode(request: Request): string | null {
  const raw = readCookie(request.headers.get('cookie'), REFERRAL_COOKIE)
  if (raw === null) return null
  const code = normalizeCode(raw)
  return isValidCode(code) ? code : null
}

export type Referrer = {
  id: string
  handle: string
  ownerId: string | null
}

export async function findReferrerByCode(
  db: D1Database,
  code: string,
): Promise<Referrer | null> {
  const row = await db
    .prepare('SELECT id, handle, owner_id FROM profile WHERE referral_code = ?')
    .bind(code)
    .first<{ id: string; handle: string; owner_id: string | null }>()

  return row ? { id: row.id, handle: row.handle, ownerId: row.owner_id } : null
}

/**
 * The self-attribution rule, pure so it can be tested without D1: a wallet
 * cannot make its own new profile a referral of a profile it already owns.
 * One wallet owns one profile, so this mostly protects the linked-wallet case
 * (and any future multi-profile exception) from farming its own code.
 */
export function canAttributeReferral(referrer: Referrer, wallet: string): boolean {
  return referrer.ownerId !== wallet
}

/**
 * Writes the edge if -- and only if -- the code is real, the cookie is valid
 * and the referrer is not the same person. Every refusal is silent: a bad
 * cookie must not make profile creation fail, and it must not tell the caller
 * which codes exist either.
 *
 * Returns whether a row changed, which is what the tests assert on.
 */
export async function attributeReferral(
  db: D1Database,
  input: { profileId: string; wallet: string; rawCode: string | null },
): Promise<boolean> {
  if (!input.rawCode) return false
  const code = normalizeCode(input.rawCode)
  if (!isValidCode(code)) return false

  const referrer = await findReferrerByCode(db, code)
  if (!referrer) return false
  if (!canAttributeReferral(referrer, input.wallet)) return false

  // A linked wallet is still the same person, even though owner_id differs.
  const linked = await db
    .prepare('SELECT 1 FROM linked_wallet WHERE profile_id = ? AND address = ? LIMIT 1')
    .bind(referrer.id, input.wallet)
    .first()
  if (linked) return false

  // `referred_by IS NULL` is the race guard: attribution happens once.
  const row = await db
    .prepare(
      'UPDATE profile SET referred_by = ? WHERE id = ? AND referred_by IS NULL RETURNING id',
    )
    .bind(referrer.id, input.profileId)
    .first<{ id: string }>()

  return row !== null
}

/**
 * The profile's code, allocating one on first ask.
 *
 * Lazy rather than at creation so a profile that never shares pays nothing,
 * and so no backfill migration is needed for the rows that predate this. The
 * `WHERE referral_code IS NULL` update is the race guard: two concurrent
 * asks still agree on one code, because only one UPDATE matches.
 */
export async function ensureReferralCode(
  db: D1Database,
  profileId: string,
): Promise<string | null> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const current = await db
      .prepare('SELECT referral_code FROM profile WHERE id = ?')
      .bind(profileId)
      .first<{ referral_code: string | null }>()
    if (!current) return null
    if (current.referral_code) return current.referral_code

    try {
      const row = await db
        .prepare(
          'UPDATE profile SET referral_code = ? WHERE id = ? AND referral_code IS NULL RETURNING referral_code',
        )
        .bind(randomCode(10), profileId)
        .first<{ referral_code: string }>()
      if (row) return row.referral_code
    } catch (error) {
      // A collision with another profile's code: try another code. Anything
      // else is a real failure and must not be swallowed.
      if (!isUniqueViolation(error)) throw error
    }
  }
  return null
}

export type ReferralSummary = {
  code: string | null
  /** How many profiles attributed themselves to this one. */
  count: number
  /** The newest few, as handles only -- the same public link the sheet shows. */
  handles: string[]
}

export async function referralSummary(
  db: D1Database,
  profileId: string,
): Promise<ReferralSummary> {
  const code = await ensureReferralCode(db, profileId)

  const [count, handles] = await Promise.all([
    db
      .prepare('SELECT COUNT(*) AS n FROM profile WHERE referred_by = ?')
      .bind(profileId)
      .first<{ n: number }>(),
    db
      .prepare(
        'SELECT handle FROM profile WHERE referred_by = ? ORDER BY created_at DESC LIMIT 10',
      )
      .bind(profileId)
      .all<{ handle: string }>(),
  ])

  return {
    code,
    count: count?.n ?? 0,
    handles: handles.results.map((row) => row.handle),
  }
}

/** The redirect target for /ref/<code>: the inviter's sheet and the code to set. */
export async function findReferralTarget(
  db: D1Database,
  rawCode: string,
): Promise<{ handle: string; code: string } | null> {
  const code = normalizeCode(rawCode)
  if (!isValidCode(code)) return null
  const referrer = await findReferrerByCode(db, code)
  return referrer ? { handle: referrer.handle, code } : null
}
