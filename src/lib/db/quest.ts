import type { QuestCreate, QuestPatch, QuestStatus, QuestType } from '../validation/quest'

export type Quest = {
  id: string
  profileId: string
  type: QuestType
  status: QuestStatus
  title: string
  blurb: string | null
  stack: string[]
  /** Optional so hand-built fixtures from before F-036 still typecheck; the
   *  row mapper always sets it. */
  tags?: string[]
  link: string | null
  datedOn: string | null
  pinned: boolean
  sort: number
  createdAt: string
  updatedAt: string
}

type QuestRow = {
  id: string
  profile_id: string
  type: QuestType
  status: QuestStatus
  title: string
  blurb: string | null
  stack: string
  tags: string
  link: string | null
  dated_on: string | null
  pinned: number
  sort: number
  created_at: string
  updated_at: string
}

const PATCH_COLUMNS = {
  type: 'type',
  status: 'status',
  title: 'title',
  blurb: 'blurb',
  stack: 'stack',
  tags: 'tags',
  link: 'link',
  datedOn: 'dated_on',
  pinned: 'pinned',
  sort: 'sort',
} as const satisfies Record<string, string>

type PatchKey = keyof typeof PATCH_COLUMNS

function encode(key: PatchKey, value: unknown): string | number | null {
  if (key === 'stack' || key === 'tags') return JSON.stringify(value)
  if (key === 'pinned') return value ? 1 : 0
  return value as string | number | null
}

function parseList(raw: string): string[] {
  try {
    const value = JSON.parse(raw) as unknown
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  } catch {
    // Written by this module, so malformed JSON is a bug — degrade, do not throw.
    return []
  }
}

function toQuest(row: QuestRow): Quest {

  return {
    id: row.id,
    profileId: row.profile_id,
    type: row.type,
    status: row.status,
    title: row.title,
    blurb: row.blurb,
    stack: parseList(row.stack),
    tags: parseList(row.tags),
    link: row.link,
    datedOn: row.dated_on,
    pinned: row.pinned === 1,
    sort: row.sort,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/**
 * Every quest write bumps the owning profile's `rev`, because a quest is part of
 * what the sheet renders — a cache keyed on the profile's `rev` alone would
 * otherwise serve a stale sheet after a quest edit. The bump shares the write's
 * transaction via `batch`, so the two can never disagree.
 */
function bumpProfileRev(db: D1Database, profileId: string, now: string): D1PreparedStatement {
  return db
    .prepare('UPDATE profile SET rev = rev + 1, updated_at = ? WHERE id = ?')
    .bind(now, profileId)
}

/** Same bump, for callers that hold a quest id rather than a profile id. */
function bumpProfileRevForQuest(
  db: D1Database,
  questId: string,
  now: string,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE profile
          SET rev = rev + 1, updated_at = ?
        WHERE id = (SELECT profile_id FROM quest WHERE id = ?)`,
    )
    .bind(now, questId)
}

export async function listQuestsByProfileId(
  db: D1Database,
  profileId: string,
): Promise<Quest[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM quest
        WHERE profile_id = ?
        ORDER BY pinned DESC, sort, created_at`,
    )
    .bind(profileId)
    .all<QuestRow>()

  return results.map(toQuest)
}

export async function findQuestById(db: D1Database, id: string): Promise<Quest | null> {
  const row = await db.prepare('SELECT * FROM quest WHERE id = ?').bind(id).first<QuestRow>()
  return row ? toQuest(row) : null
}

/** New quests land at the end of the list unless the caller pins a `sort`. */
export async function insertQuest(
  db: D1Database,
  profileId: string,
  input: QuestCreate,
  now = new Date().toISOString(),
): Promise<Quest> {
  const insert = db
    .prepare(
      `INSERT INTO quest (
         id, profile_id, type, status, title, blurb, stack, tags, link, dated_on,
         pinned, sort, created_at, updated_at
       ) VALUES (
         ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
         COALESCE(?, (SELECT MAX(sort) + 1 FROM quest WHERE profile_id = ?), 0),
         ?, ?
       )
       RETURNING *`,
    )
    .bind(
      crypto.randomUUID(),
      profileId,
      input.type,
      input.status,
      input.title,
      input.blurb ?? null,
      JSON.stringify(input.stack ?? []),
      JSON.stringify(input.tags ?? []),
      input.link ?? null,
      input.datedOn ?? null,
      input.pinned ? 1 : 0,
      input.sort ?? null,
      profileId,
      now,
      now,
    )

  const [inserted] = await db.batch<QuestRow>([insert, bumpProfileRev(db, profileId, now)])
  return toQuest(inserted.results[0])
}

export async function updateQuestById(
  db: D1Database,
  id: string,
  patch: QuestPatch,
  now = new Date().toISOString(),
): Promise<Quest | null> {
  const keys = (Object.keys(PATCH_COLUMNS) as PatchKey[]).filter(
    (key) => patch[key] !== undefined,
  )
  if (keys.length === 0) return findQuestById(db, id)

  const assignments = keys.map((key) => `${PATCH_COLUMNS[key]} = ?`).join(', ')
  const update = db
    .prepare(
      `UPDATE quest
          SET ${assignments}, updated_at = ?
        WHERE id = ?
        RETURNING *`,
    )
    .bind(...keys.map((key) => encode(key, patch[key])), now, id)

  // The bump runs first: after the UPDATE the quest still exists, but ordering
  // them this way keeps the pattern identical to delete, where it is required.
  const [, updated] = await db.batch<QuestRow>([bumpProfileRevForQuest(db, id, now), update])
  const row = updated.results[0]
  return row ? toQuest(row) : null
}

export async function deleteQuestById(
  db: D1Database,
  id: string,
  now = new Date().toISOString(),
): Promise<boolean> {
  // The bump must precede the DELETE — afterwards there is no row left to find
  // the owning profile through.
  const [, deleted] = await db.batch([
    bumpProfileRevForQuest(db, id, now),
    db.prepare('DELETE FROM quest WHERE id = ?').bind(id),
  ])

  return (deleted.meta.changes ?? 0) > 0
}
