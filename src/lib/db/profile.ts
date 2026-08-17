import type { Comm, ProfileCreate, ProfileKind, ProfilePatch } from '../validation/profile'

export type Profile = {
  id: string
  handle: string
  kind: ProfileKind
  displayName: string
  title: string | null
  bio: string | null
  seed: number | null
  joinedOn: string
  comms: Comm[]
  bannerConfig: Record<string, unknown> | null
  bannerUrl: string | null
  ogUrl: string | null
  /** The wallet address that can edit this profile. `null` until claimed. */
  ownerId: string | null
  /** Bumped by every write that changes what this profile renders, quests included. */
  rev: number
  createdAt: string
  updatedAt: string
}

export type ProfileRow = {
  id: string
  handle: string
  kind: ProfileKind
  display_name: string
  title: string | null
  bio: string | null
  seed: number | null
  joined_on: string
  comms: string
  banner_config: string | null
  banner_url: string | null
  og_url: string | null
  owner_id: string | null
  rev: number
  created_at: string
  updated_at: string
}

/** Patchable fields only — `handle` and `kind` are fixed at creation. */
const PATCH_COLUMNS = {
  displayName: 'display_name',
  title: 'title',
  bio: 'bio',
  seed: 'seed',
  joinedOn: 'joined_on',
  comms: 'comms',
  bannerConfig: 'banner_config',
  bannerUrl: 'banner_url',
  ogUrl: 'og_url',
} as const satisfies Record<string, string>

type PatchKey = keyof typeof PATCH_COLUMNS

const JSON_KEYS = new Set<PatchKey>(['comms', 'bannerConfig'])

function encode(key: PatchKey, value: unknown): string | number | null {
  if (JSON_KEYS.has(key)) return value === null ? null : JSON.stringify(value)
  return value as string | number | null
}

/** JSON columns are written by this module, so a parse failure is a bug, not input. */
function decodeJson<T>(raw: string | null, fallback: T): T {
  if (raw === null) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function toProfile(row: ProfileRow): Profile {
  return {
    id: row.id,
    handle: row.handle,
    kind: row.kind,
    displayName: row.display_name,
    title: row.title,
    bio: row.bio,
    seed: row.seed,
    joinedOn: row.joined_on,
    comms: decodeJson<Comm[]>(row.comms, []),
    bannerConfig: decodeJson<Record<string, unknown> | null>(row.banner_config, null),
    bannerUrl: row.banner_url,
    ogUrl: row.og_url,
    ownerId: row.owner_id,
    rev: row.rev,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function isUniqueViolation(error: unknown): boolean {
  return /UNIQUE constraint failed/i.test(String((error as Error)?.message ?? ''))
}

export async function findProfileByHandle(
  db: D1Database,
  handle: string,
): Promise<Profile | null> {
  const row = await db
    .prepare('SELECT * FROM profile WHERE handle = ?')
    .bind(handle)
    .first<ProfileRow>()

  return row ? toProfile(row) : null
}

export async function findProfileById(db: D1Database, id: string): Promise<Profile | null> {
  const row = await db.prepare('SELECT * FROM profile WHERE id = ?').bind(id).first<ProfileRow>()
  return row ? toProfile(row) : null
}

/**
 * Availability check that reads nothing but existence — the handle-checker
 * used to fetch the whole row, `banner_config` JSON included, to answer one
 * boolean.
 */
export async function isHandleTaken(db: D1Database, handle: string): Promise<boolean> {
  const row = await db.prepare('SELECT 1 FROM profile WHERE handle = ?').bind(handle).first()
  return row !== null
}

/** The sign-in lookup: does this wallet already own a profile? */
export async function findProfileByOwnerId(
  db: D1Database,
  ownerId: string,
): Promise<Profile | null> {
  const row = await db
    .prepare('SELECT * FROM profile WHERE owner_id = ?')
    .bind(ownerId)
    .first<ProfileRow>()

  return row ? toProfile(row) : null
}

/**
 * Claims an ownerless profile for a wallet — the first authenticated write
 * against a pre-auth row wins it. The `WHERE owner_id IS NULL` makes this
 * race-safe: two wallets claiming the same profile at once still commit to
 * exactly one owner, because only the first `UPDATE` matches any rows.
 */
export async function claimProfileOwner(
  db: D1Database,
  id: string,
  ownerId: string,
  now = new Date().toISOString(),
): Promise<Profile | null> {
  const row = await db
    .prepare(
      `UPDATE profile SET owner_id = ?, updated_at = ?
        WHERE id = ? AND owner_id IS NULL
        RETURNING *`,
    )
    .bind(ownerId, now, id)
    .first<ProfileRow>()

  return row ? toProfile(row) : null
}

export type InsertProfileResult =
  | { ok: true; profile: Profile }
  | { ok: false; reason: 'HANDLE_TAKEN' }

/**
 * The INSERT on its own, with the row's id chosen by the caller.
 *
 * Approving an org request needs the new profile's id inside the same `batch()`
 * that writes it, which is only possible if the id exists before the statement
 * runs. Everyone else goes through `insertProfile`.
 */
export function insertProfileStatement(
  db: D1Database,
  input: ProfileCreate,
  id: string,
  now: string,
  // `ownerId` is a separate parameter rather than a `ProfileCreate` field on
  // purpose: `ProfileCreate` is parsed straight from a request body, and
  // ownership must only ever come from a verified wallet, never the client.
  ownerId: string | null,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO profile (
         id, handle, kind, display_name, title, bio, seed, joined_on,
         comms, banner_config, banner_url, og_url, owner_id, rev, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
       RETURNING *`,
    )
    .bind(
      id,
      input.handle,
      input.kind,
      input.displayName,
      input.title ?? null,
      input.bio ?? null,
      input.seed ?? null,
      input.joinedOn,
      JSON.stringify(input.comms ?? []),
      input.bannerConfig ? JSON.stringify(input.bannerConfig) : null,
      input.bannerUrl ?? null,
      input.ogUrl ?? null,
      ownerId,
      now,
      now,
    )
}

export async function insertProfile(
  db: D1Database,
  input: ProfileCreate,
  ownerId: string | null,
  now = new Date().toISOString(),
): Promise<InsertProfileResult> {
  try {
    const row = await insertProfileStatement(db, input, crypto.randomUUID(), now, ownerId)
      .first<ProfileRow>()

    // RETURNING on a successful INSERT always yields the row.
    return { ok: true, profile: toProfile(row!) }
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: 'HANDLE_TAKEN' }
    throw error
  }
}

/**
 * Returns `null` when no such handle exists. An empty patch is a no-op that
 * deliberately does NOT bump `rev` — an edit that changed nothing should not
 * invalidate a single cache entry.
 */
export async function updateProfileByHandle(
  db: D1Database,
  handle: string,
  patch: ProfilePatch,
  now = new Date().toISOString(),
): Promise<Profile | null> {
  const keys = (Object.keys(PATCH_COLUMNS) as PatchKey[]).filter(
    (key) => patch[key] !== undefined,
  )
  if (keys.length === 0) return findProfileByHandle(db, handle)

  const assignments = keys.map((key) => `${PATCH_COLUMNS[key]} = ?`).join(', ')
  const row = await db
    .prepare(
      `UPDATE profile
          SET ${assignments}, rev = rev + 1, updated_at = ?
        WHERE handle = ?
        RETURNING *`,
    )
    .bind(...keys.map((key) => encode(key, patch[key])), now, handle)
    .first<ProfileRow>()

  return row ? toProfile(row) : null
}

/** `true` when a row was removed; quests cascade with it. */
export async function deleteProfileByHandle(db: D1Database, handle: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM profile WHERE handle = ?').bind(handle).run()
  return (result.meta.changes ?? 0) > 0
}
