import type {
  AvailabilityStatus,
  Comm,
  ProfileCreate,
  ProfileKind,
  ProfilePatch,
  ProfileSection,
} from '../validation/profile'
import { escapeLike } from './search'
import { toQuest, type Quest, type QuestRow } from './quest'

/**
 * The on-chain half of a profile, present only once it has been minted.
 *
 * One nullable object rather than five nullable columns hoisted onto `Profile`,
 * because "minted" is a single fact: these five values are all set together by
 * one verified transaction, or none of them are. A caller asking `profile.mint
 * !== null` cannot then get a `null` signature, which is the bug the flat shape
 * would invite.
 */
export type ProfileMint = {
  /** The Metaplex Core asset address. */
  asset: string
  /** The transaction that created it. */
  signature: string
  mintedAt: string
  /** What actually moved to the treasury. `0` for a free mint. */
  donationLamports: number
  /** The USD amount the donor was quoted and agreed to, in cents. */
  donationCents: number
}

/**
 * What a mint write carries — deliberately wider than `ProfileMint`.
 *
 * A mint reconciled from the chain knows the asset for certain and the rest not
 * at all: the donation lives in the transaction rather than the asset, and the
 * cents figure only ever existed as the quote somebody was shown. A null column
 * says "we did not learn this" far more honestly than a zero would, and
 * `toProfileMint` is already the place that decides how reads see it.
 */
export type ProfileMintWrite = {
  asset: string
  signature: string | null
  donationLamports: number | null
  donationCents: number | null
}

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
  /**
   * Theme, accent, layout, type scale and avatar URL as one opaque blob. Read
   * through `lib/sheet/appearance.ts`, never field-by-field.
   *
   * Optional because fixtures and callers that predate the column build
   * Profiles by hand; the row mapper always sets it.
   */
  appearance?: Record<string, unknown> | null
  /**
   * F-014, F-015, F-007. Optional on the type for the same reason
   * `appearance` is: fixtures and callers that predate the columns build
   * Profiles by hand, and the row mapper is what always sets them.
   */
  pronouns?: string | null
  location?: string | null
  timezone?: string | null
  availability?: AvailabilityStatus | null
  sections?: ProfileSection[] | null
  /** The wallet address that can edit this profile. `null` until claimed. */
  ownerId: string | null
  /** `null` until minted, which is the normal state — minting is optional. */
  mint: ProfileMint | null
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
  appearance: string | null
  pronouns: string | null
  location: string | null
  timezone: string | null
  availability: string | null
  sections: string | null
  owner_id: string | null
  mint_asset: string | null
  mint_signature: string | null
  minted_at: string | null
  donation_lamports: number | null
  donation_cents: number | null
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
  appearance: 'appearance',
  pronouns: 'pronouns',
  location: 'location',
  timezone: 'timezone',
  availability: 'availability',
  sections: 'sections',
} as const satisfies Record<string, string>

type PatchKey = keyof typeof PATCH_COLUMNS

const JSON_KEYS = new Set<PatchKey>(['comms', 'bannerConfig', 'appearance', 'sections'])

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

/**
 * `mint_asset` is the column that decides it: the unique index makes it the one
 * that cannot be half-written, and the mint UPDATE sets all five together. The
 * remaining fields are still defended with fallbacks, because rows predating
 * 0006 have NULLs in all of them and a `0` donation reads better than a `null`
 * that every caller then has to handle.
 */
function toProfileMint(row: ProfileRow): ProfileMint | null {
  if (!row.mint_asset) return null
  return {
    asset: row.mint_asset,
    signature: row.mint_signature ?? '',
    mintedAt: row.minted_at ?? row.updated_at,
    donationLamports: row.donation_lamports ?? 0,
    donationCents: row.donation_cents ?? 0,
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
    appearance: decodeJson<Record<string, unknown> | null>(row.appearance, null),
    pronouns: row.pronouns,
    location: row.location,
    timezone: row.timezone,
    availability: (row.availability as AvailabilityStatus | null) ?? null,
    sections: decodeJson<ProfileSection[] | null>(row.sections, null),
    ownerId: row.owner_id,
    mint: toProfileMint(row),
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

export type ProfileWithQuests = { profile: Profile; quests: Quest[] }

/**
 * The sheet read: a profile and its quests in **one** D1 round trip.
 *
 * Awaiting `findProfileByHandle` and then `listQuestsByProfileId` is two
 * sequential round trips, and the second cannot start until the first answers
 * because it needs the profile id. The quest statement below looks the profile
 * up by handle itself, so the two are independent and can go out together in a
 * single `batch()`: D1 sends one request and returns both result sets in order.
 *
 * `publicOnly` is the embed/OG variant -- the same filter
 * `listPublicQuestsByProfileId` applies, kept as SQL for the same reason. The
 * sheet itself wants every quest, because it also needs to know whether one is
 * scheduled (the ETag) and only filters for display afterwards.
 *
 * A missing profile is `null`, never a profile with no quests.
 */
export async function findProfileWithQuestsByHandle(
  db: D1Database,
  handle: string,
  { publicOnly = false, now = new Date().toISOString() }: { publicOnly?: boolean; now?: string } = {},
): Promise<ProfileWithQuests | null> {
  const questSql = publicOnly
    ? `SELECT * FROM quest
        WHERE profile_id = (SELECT id FROM profile WHERE handle = ?)
          AND draft = 0
          AND visibility = 'PUBLIC'
          AND (publish_at IS NULL OR publish_at <= ?)
        ORDER BY pinned DESC, sort, created_at`
    : `SELECT * FROM quest
        WHERE profile_id = (SELECT id FROM profile WHERE handle = ?)
        ORDER BY pinned DESC, sort, created_at`

  const profileStatement = db.prepare('SELECT * FROM profile WHERE handle = ?').bind(handle)
  const questStatement = publicOnly
    ? db.prepare(questSql).bind(handle, now)
    : db.prepare(questSql).bind(handle)

  const [profileResult, questResult] = await db.batch<ProfileRow | QuestRow>([
    profileStatement,
    questStatement,
  ])

  const profileRow = (profileResult.results as ProfileRow[])[0]
  if (!profileRow) return null

  return {
    profile: toProfile(profileRow),
    quests: (questResult.results as QuestRow[]).map(toQuest),
  }
}

/**
 * Availability check that reads nothing but existence — the handle-checker
 * used to fetch the whole row, `banner_config` JSON included, to answer one
 * boolean.
 *
 * An alias counts as taken. A renamed profile's old URL still redirects to the
 * owner (F-032), so handing it to somebody else would either break that
 * redirect or redirect a stranger's links to a new owner. The migration's
 * triggers enforce the same rule at the write edge.
 */
export async function isHandleTaken(db: D1Database, handle: string): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 FROM profile WHERE handle = ?
       UNION ALL
       SELECT 1 FROM handle_alias WHERE handle = ?
       LIMIT 1`,
    )
    .bind(handle, handle)
    .first()
  return row !== null
}

/**
 * The sign-in lookup: the profile this wallet controls.
 *
 * `owner_id` is the primary wallet and is checked first; `linked_wallet`
 * (F-022) is everything else. Keeping this one function as the answer means
 * every existing caller -- session, settings, notifications, badge claims --
 * accepts a linked wallet without each of them remembering to.
 */
export async function findProfileByOwnerId(
  db: D1Database,
  ownerId: string,
): Promise<Profile | null> {
  const owned = await db
    .prepare('SELECT * FROM profile WHERE owner_id = ? ORDER BY created_at LIMIT 1')
    .bind(ownerId)
    .first<ProfileRow>()

  if (owned) return toProfile(owned)

  const linked = await db
    .prepare(
      `SELECT p.* FROM profile p
         JOIN linked_wallet l ON l.profile_id = p.id
        WHERE l.address = ?`,
    )
    .bind(ownerId)
    .first<ProfileRow>()

  return linked ? toProfile(linked) : null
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
  try {
    const row = await db
      .prepare(
        `UPDATE profile SET owner_id = ?, updated_at = ?
          WHERE id = ? AND owner_id IS NULL
          RETURNING *`,
      )
      .bind(ownerId, now, id)
      .first<ProfileRow>()

    return row ? toProfile(row) : null
  } catch (error) {
    // The unique owner index refused a second profile for one wallet. The
    // caller's pre-check usually catches it; this is the race it cannot see,
    // and a 403 is a better answer than a 500.
    if (isUniqueViolation(error)) return null
    throw error
  }
}

export type InsertProfileResult =
  | { ok: true; profile: Profile }
  | { ok: false; reason: 'HANDLE_TAKEN' | 'WALLET_TAKEN' }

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
         comms, banner_config, banner_url, og_url, appearance,
         pronouns, location, timezone, availability, sections,
         owner_id, rev, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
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
      input.appearance ? JSON.stringify(input.appearance) : null,
      input.pronouns ?? null,
      input.location ?? null,
      input.timezone ?? null,
      input.availability ?? null,
      input.sections ? JSON.stringify(input.sections) : null,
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
    const message = String((error as Error)?.message ?? '')
    // The owner unique index (0029) is what makes "one profile per wallet" true
    // under a race; report it as the wallet conflict it is, not as a taken
    // handle. Checked before the generic UNIQUE case because both are UNIQUE.
    if (/UNIQUE constraint failed: profile\.owner_id/i.test(message)) {
      return { ok: false, reason: 'WALLET_TAKEN' }
    }
    // A renamed profile's old handle is an alias, and migration 0021 refuses to
    // let a new profile take it. Same answer as any other taken handle.
    if (isUniqueViolation(error) || /handle is an alias/i.test(message)) {
      return { ok: false, reason: 'HANDLE_TAKEN' }
    }
    // The wallet is linked to another profile -- a race with the pre-check in
    // handleCreateProfile, which reports it as ALREADY_HAS_PROFILE.
    if (/wallet is linked to another profile/i.test(message)) {
      return { ok: false, reason: 'WALLET_TAKEN' }
    }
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

export type RecordMintResult =
  | { ok: true; profile: Profile }
  /** This profile already has an asset — a replay, or a second tab. */
  | { ok: false; reason: 'ALREADY_MINTED' }
  /** That asset is already recorded against a different profile. */
  | { ok: false; reason: 'ASSET_TAKEN' }

/**
 * Writes a verified mint onto a profile.
 *
 * `WHERE mint_asset IS NULL` is the same race guard `claimProfileOwner` uses,
 * and it matters more here: confirming a mint is a POST the client may well
 * send twice (a retry after a timeout, a second tab, a user pressing the button
 * again), and only one of those should win. The loser gets `ALREADY_MINTED`,
 * which the API turns into a success — the mint did happen, this just was not
 * the request that recorded it.
 *
 * `rev` bumps because a minted sheet renders differently from an unminted one,
 * and `rev` is what every downstream cache key derives from.
 */
export async function recordProfileMint(
  db: D1Database,
  id: string,
  mint: ProfileMintWrite,
  now = new Date().toISOString(),
): Promise<RecordMintResult> {
  let row: ProfileRow | null
  try {
    row = await db
      .prepare(
        `UPDATE profile
            SET mint_asset = ?, mint_signature = ?, minted_at = ?,
                donation_lamports = ?, donation_cents = ?,
                rev = rev + 1, updated_at = ?
          WHERE id = ? AND mint_asset IS NULL
          RETURNING *`,
      )
      .bind(
        mint.asset,
        mint.signature,
        now,
        mint.donationLamports,
        mint.donationCents,
        now,
        id,
      )
      .first<ProfileRow>()
  } catch (error) {
    // The partial unique index on mint_asset fired: this asset is already
    // recorded, against some other profile. Distinct from ALREADY_MINTED,
    // because that one is benign and this one is somebody claiming an asset
    // that is spoken for.
    if (isUniqueViolation(error)) return { ok: false, reason: 'ASSET_TAKEN' }
    throw error
  }

  return row ? { ok: true, profile: toProfile(row) } : { ok: false, reason: 'ALREADY_MINTED' }
}

export type SitemapEntry = { handle: string; updatedAt: string }

/** Claimed profiles only, newest-updated first — for `sitemap.xml`. */
export async function listHandlesForSitemap(
  db: D1Database,
  limit = 5000,
): Promise<SitemapEntry[]> {
  const { results } = await db
    .prepare('SELECT handle, updated_at FROM profile ORDER BY updated_at DESC LIMIT ?')
    .bind(limit)
    .all<{ handle: string; updated_at: string }>()

  return results.map((row) => ({ handle: row.handle, updatedAt: row.updated_at }))
}

export type ProfileListPage = { profiles: Profile[]; total: number }

/**
 * The admin grid's page fetch — search plus an optional kind filter, newest
 * signups first. `q` matches `handle`, `display_name` or the `comms` JSON text
 * column, since there is no dedicated socials column to search instead.
 */
export async function listProfilesPage(
  db: D1Database,
  { page, pageSize, q, kind }: { page: number; pageSize: number; q?: string; kind?: ProfileKind },
): Promise<ProfileListPage> {
  const conditions: string[] = []
  const params: (string | number)[] = []

  const trimmed = q?.trim()
  if (trimmed) {
    const like = `%${escapeLike(trimmed)}%`
    conditions.push("(handle LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' OR comms LIKE ? ESCAPE '\\')")
    params.push(like, like, like)
  }
  if (kind) {
    conditions.push('kind = ?')
    params.push(kind)
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''

  const [{ total }, { results }] = await Promise.all([
    db
      .prepare(`SELECT COUNT(*) AS total FROM profile ${where}`)
      .bind(...params)
      .first<{ total: number }>()
      .then((row) => row ?? { total: 0 }),
    db
      .prepare(
        `SELECT * FROM profile ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      )
      .bind(...params, pageSize, page * pageSize)
      .all<ProfileRow>(),
  ])

  return { profiles: results.map(toProfile), total }
}

/** `true` when a row was removed; quests cascade with it. */
export async function deleteProfileByHandle(db: D1Database, handle: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM profile WHERE handle = ?').bind(handle).run()
  return (result.meta.changes ?? 0) > 0
}
