// Everything the sheet displays that is NOT stored: XP, level, pinning,
// and the display strings. All of it is derived at read time, on purpose —
// the migration notes explain why storing XP would put a cache-invalidation
// problem inside the database.
//
// Pure functions only. No React, no D1. The sheet components take the output
// of this module as props, which is what makes both of them testable.

import type { Profile } from '../db/profile'
import type { Quest } from '../db/quest'
import { MAX_PINNED_COMMS, type Comm } from '../validation/profile'
import type { QuestStatus, QuestType } from '../validation/quest'

/* ── XP and levelling ───────────────────────────────────────────────────── */

/** Flat rates, no modifiers — you should be able to do the maths in your head. */
export const QUEST_XP: Record<QuestType, number> = {
  PROJECT: 500,
  CONTENT: 300,
}

export const XP_PER_LEVEL = 1000

/** Only this many quests render on the sheet; the rest live on the quest log. */
export const PINNED_LIMIT = 6

export const questXp = (quest: Pick<Quest, 'type'>): number => QUEST_XP[quest.type]

/** The quest half of Aura. Every quest counts, pinned or not. */
export function questAuraTotal(quests: readonly Quest[]): number {
  return quests.reduce((sum, quest) => sum + questXp(quest), 0)
}

export type Progression = {
  totalXp: number
  level: number
  xpFloor: number
  xpCeil: number
  /** 0–1, for the avatar ring. */
  fraction: number
  /** 0–100, rounded, for the readout. */
  percent: number
  toNext: number
  projects: number
  content: number
}

/**
 * One level per `XP_PER_LEVEL`, starting at level 1. Shared with the
 * leaderboard, which ranks a stored Aura total without building a whole
 * `Progression` for it.
 */
export function levelForAura(totalXp: number): number {
  return Math.floor(Math.max(0, totalXp) / XP_PER_LEVEL) + 1
}

/**
 * Every quest counts, pinned or not — pinning is curation, not scoring, so an
 * org cannot inflate anyone's level and neither can hiding a quest deflate it.
 *
 * `badgeAura`, `baseAura` and `vouchAura` are passed in rather than stored for
 * the same reason quest XP is derived: a badge is a third-party claim, a GitHub
 * signal is raw data, and a vouch movement is a ledger row, and all three are
 * worth what the pure functions say, not what a column somebody could edit
 * says. The defaults keep every caller that has none of them (the OG card, the
 * embed, mint metadata, tests) unchanged.
 *
 * The total is clamped at zero because the vouch component can be negative:
 * downvotes may outweigh earlier vouches while base Aura covers the
 * difference. That is the same wall the vouch engine itself resolves against,
 * so a sheet can never show a level for a negative score.
 */
export function deriveProgression(
  quests: readonly Quest[],
  badgeAura = 0,
  baseAura = 0,
  vouchAura = 0,
): Progression {
  const totalXp = Math.max(0, questAuraTotal(quests) + badgeAura + baseAura + vouchAura)
  const level = levelForAura(totalXp)
  const xpFloor = (level - 1) * XP_PER_LEVEL
  const earned = totalXp - xpFloor

  return {
    totalXp,
    level,
    xpFloor,
    xpCeil: level * XP_PER_LEVEL,
    fraction: earned / XP_PER_LEVEL,
    percent: Math.round((earned / XP_PER_LEVEL) * 100),
    toNext: level * XP_PER_LEVEL - totalXp,
    projects: quests.filter((quest) => quest.type === 'PROJECT').length,
    content: quests.filter((quest) => quest.type === 'CONTENT').length,
  }
}

/* ── Aura history (F-084) ────────────────────────────────────────────────── */

/**
 * The ledger fields the chart needs, structurally. `aura_ledger` is the only
 * writer of these and it is append-only, so a movement never changes after it
 * lands.
 */
export type AuraLedgerMovement = {
  id: number
  kind: string
  delta: number
  /** The ledger's running balance after this movement, not the sheet total. */
  auraAfter: number
  createdAt: string
}

export type AuraHistoryPoint = {
  id: number
  kind: string
  /** Short display label for the kind. */
  label: string
  delta: number
  aura: number
  createdAt: string
}

export type AuraHistory = {
  /** Oldest first, so the chart reads left to right like a timeline. */
  points: AuraHistoryPoint[]
  /** Sum of the visible movements. */
  net: number
  /** The ledger's running balance after the newest visible movement. */
  ledgerTotal: number
}

const AURA_KIND_LABEL: Record<string, string> = {
  VOUCH_TARGET: 'VOUCH',
  VOUCH_VOTER: 'VOTER',
  CONTEST: 'CONTEST',
  VESTING: 'VESTING',
}

/**
 * Turns ledger rows into a chart series.
 *
 * Sorted by `id` rather than trusting the caller's order: the ledger read is
 * newest-first, and a chart drawn right-to-left is worse than useless. Entries
 * that share a timestamp (one resolution writes a whole batch at once) still
 * order deterministically because the id is monotonic.
 *
 * No aggregation by cycle on purpose: one bar per movement is what makes a
 * purchase's vesting entry visibly distinct from a vouch, and the ledger is
 * already the summary.
 */
export function auraHistory(entries: readonly AuraLedgerMovement[]): AuraHistory {
  const points = [...entries]
    .sort((a, b) => a.id - b.id)
    .map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      label: AURA_KIND_LABEL[entry.kind] ?? entry.kind,
      delta: entry.delta,
      aura: entry.auraAfter,
      createdAt: entry.createdAt,
    }))

  return {
    points,
    net: points.reduce((sum, point) => sum + point.delta, 0),
    ledgerTotal: points.length > 0 ? points[points.length - 1].aura : 0,
  }
}

/** Relies on the DB's `pinned DESC, sort, created_at` ordering being preserved. */
export function pinnedQuests(quests: readonly Quest[]): Quest[] {
  return quests.filter((quest) => quest.pinned).slice(0, PINNED_LIMIT)
}

/* ── Quest publication (F-009, F-011) ───────────────────────────────────── */

/**
 * Whether a quest belongs on a public surface.
 *
 * Three independent reasons to hide one, and they compose: a draft is never
 * public whatever its visibility, an unlisted quest is never public whatever
 * its draft flag, and a scheduled quest is hidden until its time. The clock is
 * a parameter so the rule is testable and so a caller can pin one "now" for a
 * whole page rather than letting two quests straddle a millisecond.
 *
 * Absent fields read as the column defaults -- public, published -- which is
 * what keeps hand-built fixtures and pre-migration rows visible.
 */
export function isQuestPublic(
  quest: Pick<Quest, 'draft' | 'visibility' | 'publishAt'>,
  now: number = Date.now(),
): boolean {
  if (quest.draft === true) return false
  if ((quest.visibility ?? 'PUBLIC') !== 'PUBLIC') return false
  if (quest.publishAt) {
    const at = Date.parse(quest.publishAt)
    // An unparseable timestamp is treated as "later", not "now": the safe
    // answer for something whose whole purpose is to hold a quest back.
    if (Number.isNaN(at) || at > now) return false
  }
  return true
}

/** The public subset, order preserved. */
export function publicQuests(quests: readonly Quest[], now: number = Date.now()): Quest[] {
  return quests.filter((quest) => isQuestPublic(quest, now))
}

/** True while a public quest is waiting on its publish time. */
export function hasPendingPublish(
  quests: readonly Quest[],
  now: number = Date.now(),
): boolean {
  return pendingPublishAt(quests, now) !== null
}

/**
 * The earliest future publish time among public quests, or null.
 *
 * The page folds this into its ETag: a scheduled quest appears without a write,
 * so a plain `rev`-keyed tag would keep answering 304 forever after it fired.
 * Including the boundary makes the tag change exactly once -- when the schedule
 * is set, and again when it is no longer in the future.
 */
export function pendingPublishAt(
  quests: readonly Quest[],
  now: number = Date.now(),
): number | null {
  const times = quests
    .filter(
      (quest) =>
        quest.draft !== true &&
        (quest.visibility ?? 'PUBLIC') === 'PUBLIC' &&
        typeof quest.publishAt === 'string',
    )
    .map((quest) => Date.parse(quest.publishAt as string))
    .filter((time) => !Number.isNaN(time) && time > now)
    .sort((a, b) => a - b)

  return times[0] ?? null
}

/**
 * Moves one entry to another index, returning a new array. Out-of-range
 * indexes return the list unchanged, because drag events fire generously and
 * an index is client-supplied.
 */
export function reorderQuests(quests: readonly Quest[], from: number, to: number): Quest[] {
  if (from === to || from < 0 || to < 0 || from >= quests.length || to >= quests.length) {
    return [...quests]
  }
  const next = [...quests]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}


/**
 * The comms that go on the ID card, in the order they were saved.
 *
 * Pinning nothing is the ordinary case — most people fill the form and never
 * open the card — so an unpinned profile falls back to the first few rather
 * than printing a card with an empty half. Choosing even one pin is a
 * deliberate act, and from then on the card shows exactly that choice.
 */
export function pinnedComms(comms: readonly Comm[]): Comm[] {
  const filled = comms.filter((comm) => comm.handle.trim())
  const chosen = filled.filter((comm) => comm.pinned)
  return (chosen.length > 0 ? chosen : filled).slice(0, MAX_PINNED_COMMS)
}

/* ── Identity extras (F-014, F-015) ─────────────────────────────────────── */

const AVAILABILITY_LABEL: Record<string, string> = {
  OPEN_TO_COLLAB: 'OPEN TO COLLAB',
  OPEN_TO_WORK: 'OPEN TO WORK',
  HIRING: 'HIRING',
  MENTORING: 'MENTORING',
}

/** A stored value that is no longer in the set reads as nothing, not as noise. */
export function availabilityLabel(value: string | null | undefined): string | null {
  return value ? (AVAILABILITY_LABEL[value] ?? null) : null
}

/** `Asia/Kolkata` → `ASIA / KOLKATA`, which is how a person reads it at a glance. */
export function timezoneLabel(value: string | null | undefined): string | null {
  if (!value) return null
  return value.replace(/_/g, ' ').replace('/', ' / ').toUpperCase()
}

/* ── Display strings ────────────────────────────────────────────────────── */

const MONTHS = [
  'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
  'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC',
]

/**
 * `2021-03-14` → `MAR 2021`. Parsed as a string rather than through `Date`
 * deliberately: `new Date('2021-03-01')` is UTC midnight, which renders as
 * FEB for anyone west of Greenwich. A stored date is a date, not an instant.
 */
export function formatMonth(iso: string | null): string | null {
  if (!iso) return null

  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(iso)
  if (!match) return null

  const month = Number(match[2])
  if (month < 1 || month > 12) return null

  return `${MONTHS[month - 1]} ${match[1]}`
}

/** The column stays underscored to match the CHECK; the space is a view concern. */
export function statusLabel(status: QuestStatus): string {
  return status === 'IN_PROGRESS' ? 'IN PROGRESS' : status
}

/**
 * An undated quest still in progress is the one case with something to say —
 * it is in flight. An undated quest that shipped just has no date.
 */
export function questDateLabel(quest: Pick<Quest, 'datedOn' | 'status'>): string {
  const month = formatMonth(quest.datedOn)
  if (month) return month
  return quest.status === 'IN_PROGRESS' ? 'IN FLIGHT' : ''
}

/**
 * `link` is stored exactly as typed (`github.com/x`), so anything putting it in
 * an href has to add the scheme. Prefixing is also what makes this safe: the
 * result always starts with `https://`, so a stored `javascript:` payload that
 * predates validation becomes a broken link rather than an executable one.
 */
export function questHref(link: string | null): string | null {
  if (!link) return null
  return /^https?:\/\//i.test(link) ? link : `https://${link}`
}

/** Host-ish prefix of a bare link, for the card's trailing label. */
export function linkLabel(link: string | null): string {
  if (!link) return ''
  return link.replace(/^https?:\/\//i, '').split('/')[0]
}

/* ── Identity ───────────────────────────────────────────────────────────── */

/**
 * The portrait needs a number and `seed` is nullable, so an unseeded profile
 * falls back to a hash of its handle: stable across renders and across
 * machines, which a random default would not be.
 */
export function avatarSeed(profile: Pick<Profile, 'seed' | 'handle'>): number {
  if (profile.seed !== null) return profile.seed

  // FNV-1a.
  let hash = 0x811c9dc5
  for (let i = 0; i < profile.handle.length; i += 1) {
    hash ^= profile.handle.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/**
 * The public host the QR code, the card and the share strip all point at.
 * Taken from Astro's configured `site` so a preview or a future domain does
 * not silently keep printing giftro.fun into people's shared links.
 */
const SITE_HOST = (import.meta.env.SITE ?? 'https://giftro.fun')
  .replace(/^https?:\/\//, '')
  .replace(/\/$/, '')

/** What the sheet, the QR code and the share strip all point at. */
export function profileUrl(handle: string, origin: string = SITE_HOST): string {
  return `${origin}/${handle}`
}

/**
 * Version stamp for a rendered sheet. `rev` is bumped by every write that
 * changes what the profile renders — quest writes included, in the same batch —
 * so the pair is a complete stamp and a repeat visit can be answered with a 304.
 *
 * Weak, because two responses at the same `rev` are semantically identical but
 * not guaranteed byte-identical.
 */
export function profileEtag(profile: Pick<Profile, 'handle' | 'rev'>): string {
  return `W/"${profile.handle}-${profile.rev}"`
}

/**
 * What a browser is allowed to do with a sheet: nothing but revalidate. The
 * body is one `rev` away from being wrong, so a fresh copy is never served from
 * the browser's own cache without asking.
 */
export const SHEET_CACHE_CONTROL = 'public, max-age=0, must-revalidate'

/**
 * What the edge is allowed to do: a minute fresh, then ten minutes of serving
 * the old body while it fetches a new one in the background. Short freshness is
 * the point -- an edit is visible almost immediately -- and the long stale
 * window is what keeps a popular sheet from re-rendering on every request.
 */
export const SHEET_CDN_CACHE_CONTROL = 'public, max-age=60, stale-while-revalidate=600'

/**
 * The headers both the 200 and the 304 of a sheet carry.
 *
 * One function, so the two responses cannot drift: a 304 without the CDN
 * directive would be revalidated but never re-cached, and a 200 without the
 * ETag could never become a 304. The ETag is the caller's, because a scheduled
 * quest folds a publish time into it.
 */
export function sheetCacheHeaders(etag: string): Headers {
  const headers = new Headers()
  headers.set('ETag', etag)
  headers.set('Cache-Control', SHEET_CACHE_CONTROL)
  headers.set('Cloudflare-CDN-Cache-Control', SHEET_CDN_CACHE_CONTROL)
  return headers
}
