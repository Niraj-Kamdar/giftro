/**
 * F-129: when an admin may take a handle away from whoever holds it.
 *
 * One pure decision, so the rules are testable without D1 and cannot drift
 * between the admin UI (which previews them), the API (which enforces them)
 * and `docs/trust-and-safety.md` (which explains them).
 *
 * What a reclaim IS: the incumbent profile is renamed to a generated alias and
 * notified; the handle becomes free for its rightful owner. What it is NOT: a
 * deletion. No profile row is ever removed by this path, and the old handle is
 * deliberately NOT written to `handle_alias` -- an alias would keep the handle
 * unclaimable forever, which is the opposite of the point.
 */

import { FieldReader, type Validated } from '../validation/field'
import { HANDLE_MAX_LENGTH, validateHandle } from '../validation/handle'

export const RECLAIM_REASONS = ['DORMANT', 'SQUATTING', 'IMPERSONATION'] as const
export type ReclaimReason = (typeof RECLAIM_REASONS)[number]

export const RECLAIM_REASON_LABELS: Record<ReclaimReason, string> = {
  DORMANT: 'Dormant for a year',
  SQUATTING: 'Squatted: inactive and empty',
  IMPERSONATION: 'Impersonation confirmed by a report',
}

export const MAX_RECLAIM_NOTE_LENGTH = 500

export type ReclaimRequest = {
  handle: string
  reason: ReclaimReason
  note: string | null
}

/** `{ handle, reason, note? }` for the admin action. */
export function parseReclaimRequest(body: unknown): Validated<ReclaimRequest> {
  const reader = new FieldReader(body)
  const handle = reader.text('handle', HANDLE_MAX_LENGTH)
  const reason = reader.enum('reason', RECLAIM_REASONS)
  const note = reader.nullableText('note', MAX_RECLAIM_NOTE_LENGTH)

  const errors = [...reader.errors]
  if (handle === undefined && !reader.has('handle')) {
    errors.push({ field: 'handle', reason: 'REQUIRED' })
  }
  if (reason === undefined && !reader.has('reason')) {
    errors.push({ field: 'reason', reason: 'REQUIRED' })
  }

  if (errors.length > 0 || handle === undefined || reason === undefined) {
    return { ok: false, errors }
  }

  return { ok: true, value: { handle, reason, note: note ?? null } }
}

/** A profile untouched for a year is dormant by any reading. */
export const DORMANT_AFTER_DAYS = 365
/** Inactive, empty and never minted: the classic squatter. Shorter than dormant. */
export const SQUAT_AFTER_DAYS = 90
/**
 * The rate limit for this action, kept in `handle_reclaim` rather than KV: one
 * reclaim per profile per month. A reclaimed profile has already been renamed,
 * so a second action inside the window is either a mistake or an attempt to
 * keep chasing the same account.
 */
export const RECLAIM_COOLDOWN_DAYS = 30

/** Everything the rules read. Assembled from D1 by `findReclaimCandidate`. */
export type ReclaimSubject = {
  kind: 'USER' | 'ORG'
  /** `profile.verified` -- the admin-reviewed mark, never bought. */
  verified: boolean
  /** `profile.mint !== null`: a soulbound asset already points at this row. */
  minted: boolean
  updatedAt: string
  questCount: number
  openImpersonationReports: number
  /** Reclaims of this profile inside `RECLAIM_COOLDOWN_DAYS`, for the rate limit. */
  reclaimsInCooldown: number
}

export type ReclaimRefusal =
  | 'ORG_PROFILE'
  | 'VERIFIED_PROFILE'
  | 'MINTED_PROFILE'
  | 'RECENTLY_RECLAIMED'
  | 'NOT_DORMANT'
  | 'NOT_SQUATTED'
  | 'NO_IMPERSONATION_REPORT'
  | 'BAD_TIMESTAMP'

export type ReclaimAssessment =
  | { eligible: true; ageDays: number }
  | { eligible: false; refusal: ReclaimRefusal; message: string }

export const RECLAIM_REFUSAL_MESSAGES: Record<ReclaimRefusal, string> = {
  ORG_PROFILE:
    'Org handles are not reclaimed here. An org dispute goes through the org request queue, where the incumbent can be released deliberately.',
  VERIFIED_PROFILE: 'This profile carries the verified mark. Unverify it first if it is wrong.',
  MINTED_PROFILE:
    'This profile has a soulbound mint. A dormant or empty minted profile is left alone; only a confirmed impersonation may rename one.',
  RECENTLY_RECLAIMED: `This profile was already reclaimed in the last ${RECLAIM_COOLDOWN_DAYS} days.`,
  NOT_DORMANT: `Not dormant: it was changed in the last ${DORMANT_AFTER_DAYS} days.`,
  NOT_SQUATTED: `Not squatting: it needs ${SQUAT_AFTER_DAYS}+ days without a change AND no quests.`,
  NO_IMPERSONATION_REPORT:
    'No open impersonation report names this profile. File one first, or use the report queue.',
  BAD_TIMESTAMP: 'The profile has no readable update time, so its age cannot be judged.',
}

/** Whole days between an ISO timestamp and `now`; `null` when unparseable. */
export function ageInDays(iso: string, now = new Date()): number | null {
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return null
  return Math.max(0, Math.floor((now.getTime() - then) / 86_400_000))
}

/**
 * The rules, in the order they are checked. Every refusal names the rule that
 * stopped it so the admin UI can show the same sentence the API returns.
 *
 * The universal refusals come first: they hold whatever the reason is. The
 * reason-specific rules then decide on age or on a report.
 */
export function assessReclaim(
  subject: ReclaimSubject,
  reason: ReclaimReason,
  now = new Date(),
): ReclaimAssessment {
  const refuse = (refusal: ReclaimRefusal): ReclaimAssessment => ({
    eligible: false,
    refusal,
    message: RECLAIM_REFUSAL_MESSAGES[refusal],
  })

  // An org is an institution, and its handle may be on badges and events. The
  // org queue already has an explicit release path for it.
  if (subject.kind === 'ORG') return refuse('ORG_PROFILE')
  // The verified mark means an admin already looked at this identity.
  if (subject.verified) return refuse('VERIFIED_PROFILE')
  // The rate limit: one reclaim per profile per cooldown window.
  if (subject.reclaimsInCooldown > 0) return refuse('RECENTLY_RECLAIMED')

  const ageDays = ageInDays(subject.updatedAt, now)
  if (ageDays === null) return refuse('BAD_TIMESTAMP')

  switch (reason) {
    case 'DORMANT':
      // A minted profile is a permanent on-chain identity; reclaiming it would
      // silently move somebody's soulbound asset's home page.
      if (subject.minted) return refuse('MINTED_PROFILE')
      return ageDays >= DORMANT_AFTER_DAYS ? { eligible: true, ageDays } : refuse('NOT_DORMANT')

    case 'SQUATTING':
      if (subject.minted) return refuse('MINTED_PROFILE')
      return ageDays >= SQUAT_AFTER_DAYS && subject.questCount === 0
        ? { eligible: true, ageDays }
        : refuse('NOT_SQUATTED')

    case 'IMPERSONATION':
      // Allowed even for a minted profile: the metadata URL is keyed by profile
      // id, so a rename does not orphan the asset. It still needs an open report
      // -- the queue is the evidence, not an admin's memory.
      return subject.openImpersonationReports > 0
        ? { eligible: true, ageDays }
        : refuse('NO_IMPERSONATION_REPORT')
  }
}

/**
 * The alias an incumbent is renamed to: `<handle>-r<hex>`, built to satisfy the
 * same handle rules as any other handle.
 *
 * The base is truncated so the whole thing fits `HANDLE_MAX_LENGTH`, and
 * trailing hyphens are trimmed because a handle may not end with one. The
 * suffix is a parameter, not random here, so the function is pure and a test
 * can pin the layout; the caller retries with fresh random suffixes until one
 * is free.
 */
export function generatedAlias(handle: string, suffix: string): string {
  const cleaned = suffix
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8)
  const tail = `-r${cleaned}`
  const room = Math.max(1, HANDLE_MAX_LENGTH - tail.length)
  const base = handle.slice(0, room).replace(/-+$/, '') || 'profile'
  return `${base}${tail}`
}

/**
 * True when a handle looks like one this policy generated. Used by the admin UI
 * to warn before choosing a reclaim target, never to grant an exemption.
 */
export function isGeneratedAlias(handle: string): boolean {
  return /-r[a-z0-9]{1,8}$/.test(handle) && validateHandle(handle).ok
}
