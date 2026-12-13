/**
 * Discovery (F-042, F-043, F-045, F-049): who is like you, what moved this
 * week, and the searches you asked to keep.
 *
 * Everything here is derived from rows the product already writes — profile
 * creation and updates, quests, badge claims and issuance. No analytics event
 * feeds it, deliberately: view counts are per-visitor/deduped beacons and
 * turning them into a ranking would make a page view a write on the hot path
 * (and would rank whoever got linked most, which is not the same thing as who
 * is doing the work).
 */

import type { ProfileKind } from '../validation/profile'
import type { SearchKind, SearchSort } from './search'
import { isUniqueViolation } from './profile'

/* ── Shared shapes ─────────────────────────────────────────────────────── */

export type DiscoveryHit = {
  handle: string
  displayName: string
  title: string | null
  kind: ProfileKind
  seed: number | null
}

type DiscoveryRow = {
  handle: string
  display_name: string
  title: string | null
  kind: ProfileKind
  seed: number | null
}

const toHit = (row: DiscoveryRow): DiscoveryHit => ({
  handle: row.handle,
  displayName: row.display_name,
  title: row.title,
  kind: row.kind,
  seed: row.seed,
})

/** One week is the window for trending, new and the digest. */
export const TRENDING_WINDOW_DAYS = 7

/** ISO instant `days` before `now`. Pure, so the window is testable. */
export function windowStart(now: Date, days = TRENDING_WINDOW_DAYS): string {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString()
}

/* ── F-042: similar profiles ───────────────────────────────────────────── */

/** Raw signals, kept separate from the score so each can be shown. */
export type SimilarSignals = {
  sharedSkills: number
  sharedBadges: number
  sameKind: boolean
}

export type SimilarProfile = DiscoveryHit & {
  score: number
  reason: 'skills' | 'badges' | 'kind' | 'recent'
}

/**
 * Weights: a shared skill is the strongest signal (it is deliberate and
 * filterable), a shared badge means the same communities recognised both, and
 * the same kind is a tiebreaker. The numbers only have to be ordered, not
 * calibrated.
 */
export function similarScore({ sharedSkills, sharedBadges, sameKind }: SimilarSignals): number {
  return sharedSkills * 3 + sharedBadges * 2 + (sameKind ? 1 : 0)
}

export function similarReason(signals: SimilarSignals): SimilarProfile['reason'] {
  if (signals.sharedSkills > 0) return 'skills'
  if (signals.sharedBadges > 0) return 'badges'
  if (signals.sameKind) return 'kind'
  return 'recent'
}

/**
 * People like this profile, best first, with recent profiles as the floor.
 *
 * The fallback is not decoration: most profiles have no skills or badges yet,
 * and a "similar" box that is empty for almost everyone would be a feature that
 * only works after the directory is dense. Filling from recent keeps it useful
 * from the first profile.
 */
export async function findSimilarProfiles(
  db: D1Database,
  profileId: string,
  limit = 6,
): Promise<SimilarProfile[]> {
  const { results } = await db
    .prepare(
      `WITH me AS (SELECT id, kind FROM profile WHERE id = ?),
       shared_skills AS (
         SELECT ps.profile_id, COUNT(*) AS n
           FROM profile_skill ps
          WHERE ps.profile_id != (SELECT id FROM me)
            AND ps.skill IN (
              SELECT skill FROM profile_skill WHERE profile_id = (SELECT id FROM me)
            )
          GROUP BY ps.profile_id
       ),
       shared_badges AS (
         SELECT other.recipient_profile_id AS profile_id,
                COUNT(DISTINCT other.template_id) AS n
           FROM badge mine
           JOIN badge other ON other.template_id = mine.template_id
          WHERE mine.recipient_profile_id = (SELECT id FROM me)
            AND mine.status = 'CLAIMED'
            AND other.status = 'CLAIMED'
            AND other.recipient_profile_id IS NOT NULL
            AND other.recipient_profile_id != (SELECT id FROM me)
          GROUP BY other.recipient_profile_id
       )
       SELECT p.handle, p.display_name, p.title, p.kind, p.seed,
              COALESCE(ss.n, 0) AS shared_skills,
              COALESCE(sb.n, 0) AS shared_badges,
              CASE WHEN p.kind = (SELECT kind FROM me) THEN 1 ELSE 0 END AS same_kind
         FROM profile p
         LEFT JOIN shared_skills ss ON ss.profile_id = p.id
         LEFT JOIN shared_badges sb ON sb.profile_id = p.id
        WHERE p.id != (SELECT id FROM me)
        ORDER BY (COALESCE(ss.n, 0) * 3 + COALESCE(sb.n, 0) * 2
                  + CASE WHEN p.kind = (SELECT kind FROM me) THEN 1 ELSE 0 END) DESC,
                 p.updated_at DESC,
                 p.handle ASC
        LIMIT ?`,
    )
    .bind(profileId, limit)
    .all<
      DiscoveryRow & {
        shared_skills: number
        shared_badges: number
        same_kind: number
      }
    >()

  const ranked = results.map((row) => {
    const signals: SimilarSignals = {
      sharedSkills: row.shared_skills,
      sharedBadges: row.shared_badges,
      sameKind: row.same_kind === 1,
    }
    return {
      ...toHit(row),
      score: similarScore(signals),
      reason: similarReason(signals),
    }
  })

  const recent = ranked.length < limit ? await listRecentProfiles(db, limit, profileId) : []

  return fillWithRecent(ranked, recent, limit)
}

/** Appends fallback rows until `limit`, never duplicating a handle. */
export function fillWithRecent(
  ranked: SimilarProfile[],
  recent: DiscoveryHit[],
  limit: number,
): SimilarProfile[] {
  const out = [...ranked]
  const seen = new Set(out.map((entry) => entry.handle))

  for (const entry of recent) {
    if (out.length >= limit) break
    if (seen.has(entry.handle)) continue
    seen.add(entry.handle)
    out.push({ ...entry, score: 0, reason: 'recent' })
  }

  return out.slice(0, limit)
}

/** Newest-updated profiles, optionally excluding one. */
export async function listRecentProfiles(
  db: D1Database,
  limit = 6,
  excludeProfileId?: string,
): Promise<DiscoveryHit[]> {
  const { results } = await db
    .prepare(
      `SELECT handle, display_name, title, kind, seed
         FROM profile
        WHERE (? IS NULL OR id != ?)
        ORDER BY updated_at DESC, handle ASC
        LIMIT ?`,
    )
    .bind(excludeProfileId ?? null, excludeProfileId ?? null, limit)
    .all<DiscoveryRow>()

  return results.map(toHit)
}

/* ── F-043: trending and new this week ─────────────────────────────────── */

export type TrendingSignals = {
  created: boolean
  updated: boolean
  quests: number
  claimedBadges: number
  issuedBadges: number
}

/**
 * What "trending" means, in one place: creating a profile counts, touching it
 * counts less, a shipped quest counts, a badge somebody claimed counts most
 * (it is third-party proof), and an org issuing badges counts because that is
 * the supply side of the same loop.
 */
export function trendingScore(signals: TrendingSignals): number {
  return (
    (signals.created ? 2 : 0) +
    (signals.updated ? 1 : 0) +
    signals.quests * 2 +
    signals.claimedBadges * 3 +
    signals.issuedBadges * 2
  )
}

export type TrendingProfile = DiscoveryHit & {
  score: number
  signals: TrendingSignals
}

/**
 * Profiles with activity inside the window, ranked by `trendingScore`.
 *
 * The window is passed in rather than read from the clock so the query is
 * deterministic in tests. A profile's own `updated_at` moves on quest and badge
 * writes, but an org that only *issued* badges does not move it, which is why
 * issuance is counted explicitly rather than inferred from the timestamp.
 */
export async function listTrendingProfiles(
  db: D1Database,
  since: string,
  limit = 8,
): Promise<TrendingProfile[]> {
  const { results } = await db
    .prepare(
      `WITH p0(since) AS (VALUES (?)),
       activity AS (
         SELECT prof.id,
                CASE WHEN prof.created_at >= p0.since THEN 1 ELSE 0 END AS created,
                CASE WHEN prof.updated_at >= p0.since THEN 1 ELSE 0 END AS updated,
                (SELECT COUNT(*) FROM quest q
                  WHERE q.profile_id = prof.id AND q.created_at >= p0.since) AS quests,
                (SELECT COUNT(*) FROM badge b
                  WHERE b.recipient_profile_id = prof.id
                    AND b.status = 'CLAIMED'
                    AND COALESCE(b.claimed_at, b.updated_at) >= p0.since) AS claimed_badges,
                (SELECT COUNT(*) FROM badge b
                  WHERE b.issuer_profile_id = prof.id
                    AND b.issued_at >= p0.since) AS issued_badges
           FROM profile prof, p0
       )
       SELECT p.handle, p.display_name, p.title, p.kind, p.seed,
              a.created, a.updated, a.quests, a.claimed_badges, a.issued_badges
         FROM activity a
         JOIN profile p ON p.id = a.id
        WHERE a.created + a.updated + a.quests + a.claimed_badges + a.issued_badges > 0
        ORDER BY (a.created * 2 + a.updated + a.quests * 2 + a.claimed_badges * 3
                  + a.issued_badges * 2) DESC,
                 p.updated_at DESC,
                 p.handle ASC
        LIMIT ?`,
    )
    .bind(since, limit)
    .all<
      DiscoveryRow & {
        created: number
        updated: number
        quests: number
        claimed_badges: number
        issued_badges: number
      }
    >()

  return results
    .map((row) => {
      const signals: TrendingSignals = {
        created: row.created === 1,
        updated: row.updated === 1,
        quests: row.quests,
        claimedBadges: row.claimed_badges,
        issuedBadges: row.issued_badges,
      }
      return { ...toHit(row), signals, score: trendingScore(signals) }
    })
    .filter((entry) => entry.score > 0)
}

/** Profiles created inside the window, newest first. */
export async function listNewProfiles(
  db: D1Database,
  since: string,
  limit = 8,
): Promise<DiscoveryHit[]> {
  const { results } = await db
    .prepare(
      `SELECT handle, display_name, title, kind, seed
         FROM profile
        WHERE created_at >= ?
        ORDER BY created_at DESC, handle ASC
        LIMIT ?`,
    )
    .bind(since, limit)
    .all<DiscoveryRow>()

  return results.map(toHit)
}

export type BadgeFeedEntry = {
  name: string
  kind: string
  issuerHandle: string
  issuerDisplayName: string
  recipientHandle: string | null
  /** When it landed on a sheet. */
  at: string
}

/** Badges claimed inside the window, newest first. The digest's third block. */
export async function listRecentBadges(
  db: D1Database,
  since: string,
  limit = 8,
): Promise<BadgeFeedEntry[]> {
  const { results } = await db
    .prepare(
      `SELECT t.name, t.kind, ip.handle AS issuer_handle,
              ip.display_name AS issuer_display_name,
              rp.handle AS recipient_handle,
              COALESCE(b.claimed_at, b.updated_at) AS at
         FROM badge b
         JOIN badge_template t ON t.id = b.template_id
         JOIN profile ip ON ip.id = b.issuer_profile_id
    LEFT JOIN profile rp ON rp.id = b.recipient_profile_id
        WHERE b.status = 'CLAIMED'
          AND COALESCE(b.claimed_at, b.updated_at) >= ?
        ORDER BY at DESC
        LIMIT ?`,
    )
    .bind(since, limit)
    .all<{
      name: string
      kind: string
      issuer_handle: string
      issuer_display_name: string
      recipient_handle: string | null
      at: string
    }>()

  return results.map((row) => ({
    name: row.name,
    kind: row.kind,
    issuerHandle: row.issuer_handle,
    issuerDisplayName: row.issuer_display_name,
    recipientHandle: row.recipient_handle,
    at: row.at,
  }))
}

/* ── F-045: saved searches ────────────────────────────────────────────── */

/** Enough to cover a working set; the cap keeps one wallet from filling D1. */
export const MAX_SAVED_SEARCHES = 20

export type SavedSearch = {
  id: string
  profileId: string
  name: string
  query: string
  kind: SearchKind
  sort: SearchSort
  createdAt: string
}

type SavedSearchRow = {
  id: string
  profile_id: string
  name: string
  query: string
  kind: SearchKind
  sort: SearchSort
  created_at: string
}

const toSavedSearch = (row: SavedSearchRow): SavedSearch => ({
  id: row.id,
  profileId: row.profile_id,
  name: row.name,
  query: row.query,
  kind: row.kind,
  sort: row.sort,
  createdAt: row.created_at,
})

export async function listSavedSearches(
  db: D1Database,
  profileId: string,
): Promise<SavedSearch[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM saved_search
        WHERE profile_id = ?
        ORDER BY created_at DESC, name ASC`,
    )
    .bind(profileId)
    .all<SavedSearchRow>()

  return results.map(toSavedSearch)
}

export type InsertSavedSearchResult =
  | { ok: true; saved: SavedSearch }
  /** The same profile already has a search under this name. */
  | { ok: false; reason: 'NAME_TAKEN' }
  | { ok: false; reason: 'TOO_MANY' }

export async function insertSavedSearch(
  db: D1Database,
  profileId: string,
  input: { name: string; query: string; kind?: SearchKind; sort?: SearchSort },
  now = new Date().toISOString(),
): Promise<InsertSavedSearchResult> {
  const { total } = (await db
    .prepare('SELECT COUNT(*) AS total FROM saved_search WHERE profile_id = ?')
    .bind(profileId)
    .first<{ total: number }>()) ?? { total: 0 }

  if (total >= MAX_SAVED_SEARCHES) return { ok: false, reason: 'TOO_MANY' }

  try {
    const row = await db
      .prepare(
        `INSERT INTO saved_search (id, profile_id, name, query, kind, sort, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         RETURNING *`,
      )
      .bind(
        crypto.randomUUID(),
        profileId,
        input.name,
        input.query,
        input.kind ?? 'ALL',
        input.sort ?? 'relevance',
        now,
      )
      .first<SavedSearchRow>()

    return { ok: true, saved: toSavedSearch(row!) }
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: 'NAME_TAKEN' }
    throw error
  }
}

/**
 * Deletes by id *and* owner. The ownership is in the WHERE clause rather than a
 * read-then-check, so there is no gap where another profile's id could be
 * deleted after being validated.
 */
export async function deleteSavedSearch(
  db: D1Database,
  profileId: string,
  id: string,
): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM saved_search WHERE id = ? AND profile_id = ?')
    .bind(id, profileId)
    .run()

  return (result.meta.changes ?? 0) > 0
}

/** Every org handle, for the sitemap's org landing pages. */
export async function listOrgHandles(db: D1Database, limit = 5000): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT handle FROM profile WHERE kind = 'ORG' ORDER BY handle LIMIT ?")
    .bind(limit)
    .all<{ handle: string }>()

  return results.map((row) => row.handle)
}
