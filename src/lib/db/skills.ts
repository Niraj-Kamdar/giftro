/**
 * Skills (F-036) and the queries discovery builds on them.
 *
 * `profile_skill` is a real table, not a JSON column, because skills are
 * filtered on: the FTS index makes them findable, and `profile_skill_skill`
 * makes "everyone who knows Rust" a lookup rather than a scan.
 *
 * Writes go through `replaceProfileSkills`, which owns the rev bump for the
 * same reason every quest write does: a skill is part of what the sheet and the
 * search index render, so a cache keyed on `rev` must move when it changes.
 */

import type { ProfileKind } from '../validation/profile'
import { normalizeSkill, normalizeSkills, SKILL_TAXONOMY, skillSlug } from '../validation/profile'
import { isUniqueViolation } from './profile'

export type SkillCount = { skill: string; count: number }

export type SkillProfileHit = {
  handle: string
  displayName: string
  title: string | null
  kind: ProfileKind
  seed: number | null
}

type SkillProfileRow = {
  handle: string
  display_name: string
  title: string | null
  kind: ProfileKind
  seed: number | null
}

const toHit = (row: SkillProfileRow): SkillProfileHit => ({
  handle: row.handle,
  displayName: row.display_name,
  title: row.title,
  kind: row.kind,
  seed: row.seed,
})

/* ── Reads ─────────────────────────────────────────────────────────────── */

export async function listSkillsForProfile(
  db: D1Database,
  profileId: string,
): Promise<string[]> {
  const { results } = await db
    .prepare('SELECT skill FROM profile_skill WHERE profile_id = ? ORDER BY skill')
    .bind(profileId)
    .all<{ skill: string }>()

  return results.map((row) => row.skill)
}

/**
 * Every skill with at least one profile, most-common first. Grouped with the
 * column's NOCASE collation, so "React" and "react" are one entry.
 */
export async function listSkillCounts(db: D1Database, limit = 200): Promise<SkillCount[]> {
  const { results } = await db
    .prepare(
      `SELECT MIN(skill) AS skill, COUNT(*) AS count
         FROM profile_skill
        GROUP BY skill
        ORDER BY count DESC, skill ASC
        LIMIT ?`,
    )
    .bind(limit)
    .all<{ skill: string; count: number }>()

  return results
}

/**
 * The display spelling of a skill from its URL slug.
 *
 * Slugs are lossy ("Node.js" and "Nodejs" both become `node-js`), so this never
 * tries to reconstruct the name from the slug: it resolves against what is
 * stored, and against the curated taxonomy so a landing page exists for a skill
 * before anybody has listed it. Curated labels win, because they are the
 * spelling the picker offers.
 */
export function findSkillBySlug(slug: string, stored: readonly string[]): string | null {
  const matches = (skill: string) => skillSlug(skill) === slug

  return (
    SKILL_TAXONOMY.find(matches) ?? stored.find(matches) ?? null
  )
}

/** Distinct stored spellings, for slug resolution. */
export async function listStoredSkills(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare('SELECT DISTINCT skill FROM profile_skill ORDER BY skill')
    .all<{ skill: string }>()

  return results.map((row) => row.skill)
}

export type SkillProfilePage = { profiles: SkillProfileHit[]; total: number }

/** The landing page's list, newest-updated first. */
export async function listProfilesBySkill(
  db: D1Database,
  skill: string,
  { page = 0, pageSize = 24 }: { page?: number; pageSize?: number } = {},
): Promise<SkillProfilePage> {
  const normalized = normalizeSkill(skill)
  if (!normalized) return { profiles: [], total: 0 }

  const [{ total }, { results }] = await Promise.all([
    db
      .prepare('SELECT COUNT(*) AS total FROM profile_skill WHERE skill = ?')
      .bind(normalized)
      .first<{ total: number }>()
      .then((row) => row ?? { total: 0 }),
    db
      .prepare(
        `SELECT p.handle, p.display_name, p.title, p.kind, p.seed
           FROM profile p
           JOIN profile_skill s ON s.profile_id = p.id
          WHERE s.skill = ?
          ORDER BY p.updated_at DESC, p.handle ASC
          LIMIT ? OFFSET ?`,
      )
      .bind(normalized, pageSize, page * pageSize)
      .all<SkillProfileRow>(),
  ])

  return { profiles: results.map(toHit), total }
}

/* ── Writes ────────────────────────────────────────────────────────────── */

export type ReplaceSkillsResult =
  | { ok: true; skills: string[] }
  /** A second writer inserted one of these at the same time. */
  | { ok: false; reason: 'CONFLICT' }

/**
 * Sets a profile's skills to exactly `skills`, in one batch with the rev bump.
 *
 * Delete-then-insert rather than a diff: the list is at most twelve, and the
 * batch is a transaction, so the FTS triggers see a coherent row at every step
 * and a reader never observes a half-applied set.
 */
export async function replaceProfileSkills(
  db: D1Database,
  profileId: string,
  skills: readonly string[],
  now = new Date().toISOString(),
): Promise<ReplaceSkillsResult> {
  // Normalised here as well as in the request parser: this is the only writer,
  // and a duplicate that differs in case would hit the NOCASE primary key
  // halfway through the batch.
  const normalized = normalizeSkills(skills)
  const statements = [
    db.prepare('DELETE FROM profile_skill WHERE profile_id = ?').bind(profileId),
  ]

  for (const skill of normalized) {
    statements.push(
      db
        .prepare('INSERT INTO profile_skill (profile_id, skill, created_at) VALUES (?, ?, ?)')
        .bind(profileId, skill, now),
    )
  }

  statements.push(
    db
      .prepare('UPDATE profile SET rev = rev + 1, updated_at = ? WHERE id = ?')
      .bind(now, profileId),
  )

  try {
    await db.batch(statements)
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: 'CONFLICT' }
    throw error
  }

  return { ok: true, skills: normalized }
}

/**
 * Adds one skill, ignoring a duplicate. Used where a skill arrives on its own
 * rather than as an edited list.
 */
export async function addProfileSkill(
  db: D1Database,
  profileId: string,
  skill: string,
  now = new Date().toISOString(),
): Promise<boolean> {
  const normalized = normalizeSkill(skill)
  if (!normalized) return false

  const result = await db
    .prepare(
      `INSERT OR IGNORE INTO profile_skill (profile_id, skill, created_at)
       VALUES (?, ?, ?)`,
    )
    .bind(profileId, normalized, now)
    .run()

  return (result.meta.changes ?? 0) > 0
}
