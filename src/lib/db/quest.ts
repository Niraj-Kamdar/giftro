import type {
  QuestCreate,
  QuestMedia,
  QuestPatch,
  QuestStatus,
  QuestType,
  QuestVisibility,
} from '../validation/quest'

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
  /**
   * F-009, F-011, F-008, F-018. Optional for the same reason `tags` is:
   * fixtures written before these columns still typecheck, and "absent"
   * reads exactly like the column default -- public, published, no media.
   */
  visibility?: QuestVisibility
  draft?: boolean
  publishAt?: string | null
  media?: QuestMedia | null
  details?: string | null
  createdAt: string
  updatedAt: string
}

export type QuestRow = {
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
  visibility: QuestVisibility
  draft: number
  publish_at: string | null
  media: string | null
  details: string | null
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
  visibility: 'visibility',
  draft: 'draft',
  publishAt: 'publish_at',
  media: 'media',
  details: 'details',
} as const satisfies Record<string, string>

type PatchKey = keyof typeof PATCH_COLUMNS

function encode(key: PatchKey, value: unknown): string | number | null {
  if (key === 'stack' || key === 'tags' || key === 'media') {
    return value === null ? null : JSON.stringify(value)
  }
  if (key === 'pinned' || key === 'draft') return value ? 1 : 0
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

export function toQuest(row: QuestRow): Quest {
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
    visibility: row.visibility ?? 'PUBLIC',
    draft: row.draft === 1,
    publishAt: row.publish_at ?? null,
    media: parseMedia(row.media),
    details: row.details ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/** Written by this module, so a malformed value degrades to "no media". */
function parseMedia(raw: string | null): QuestMedia | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as unknown
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
    const record = value as Record<string, unknown>
    const url = (key: string) =>
      typeof record[key] === 'string' ? (record[key] as string) : null
    return { imageUrl: url('imageUrl'), linkUrl: url('linkUrl'), repo: url('repo') }
  } catch {
    return null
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

/**
 * What every public surface should show: not a draft, not unlisted, and not
 * scheduled for later. The same rule as `isQuestPublic` in `lib/sheet/view`,
 * kept here as SQL so the public pages do not ship private rows to JavaScript
 * just to filter them out.
 *
 * `now` is an ISO timestamp, compared as text -- which is why `publish_at` is
 * always normalised to UTC ISO on write.
 */
export async function listPublicQuestsByProfileId(
  db: D1Database,
  profileId: string,
  now = new Date().toISOString(),
): Promise<Quest[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM quest
        WHERE profile_id = ?
          AND draft = 0
          AND visibility = 'PUBLIC'
          AND (publish_at IS NULL OR publish_at <= ?)
        ORDER BY pinned DESC, sort, created_at`,
    )
    .bind(profileId, now)
    .all<QuestRow>()

  return results.map(toQuest)
}

/**
 * Whether this profile has a quest that will appear later without a write --
 * the one thing a read-time publish check cannot express in a static ETag. The
 * page uses it to stop answering 304s until the schedule has fired.
 */
export async function hasScheduledQuests(
  db: D1Database,
  profileId: string,
  now = new Date().toISOString(),
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 FROM quest
        WHERE profile_id = ? AND draft = 0 AND visibility = 'PUBLIC'
          AND publish_at IS NOT NULL AND publish_at > ?
        LIMIT 1`,
    )
    .bind(profileId, now)
    .first()
  return row !== null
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
         pinned, sort, visibility, draft, publish_at, media, details,
         created_at, updated_at
       ) VALUES (
         ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
         COALESCE(?, (SELECT MAX(sort) + 1 FROM quest WHERE profile_id = ?), 0),
         ?, ?, ?, ?, ?, ?, ?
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
      input.visibility ?? 'PUBLIC',
      input.draft ? 1 : 0,
      input.publishAt ?? null,
      input.media ? JSON.stringify(input.media) : null,
      input.details ?? null,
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
