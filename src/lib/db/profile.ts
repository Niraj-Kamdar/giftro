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
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO profile (
         id, handle, kind, display_name, title, bio, seed, joined_on,
         comms, banner_config, banner_url, og_url, rev, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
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
      now,
      now,
    )
}

export async function insertProfile(
  db: D1Database,
  input: ProfileCreate,
  now = new Date().toISOString(),
): Promise<InsertProfileResult> {
  try {
    const row = await insertProfileStatement(db, input, crypto.randomUUID(), now)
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
