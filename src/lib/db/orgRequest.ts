import type { OrgRequestCreate } from '../validation/orgRequest'
import type { ProfileCreate, ProfileKind } from '../validation/profile'
import {
  findProfileById,
  insertProfileStatement,
  isHandleTaken,
  isUniqueViolation,
  toProfile,
  type Profile,
  type ProfileRow,
} from './profile'

export type OrgRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED'

/** Who holds the requested handle right now, if anyone. The whole point of the queue. */
export type HandleHolder = {
  handle: string
  kind: ProfileKind
  displayName: string
}

export type OrgRequest = {
  id: string
  handle: string
  contact: string
  note: string | null
  /** The profile this becomes on approval. */
  profile: ProfileCreate
  /** The wallet that filed this — becomes the created profile's owner_id. */
  ownerId: string | null
  status: OrgRequestStatus
  decidedAt: string | null
  decisionNote: string | null
  profileId: string | null
  /**
   * The profile currently at `handle`. For a pending request this is the
   * conflict to judge; for an approved one it is the org itself.
   */
  claimedBy: HandleHolder | null
  createdAt: string
  updatedAt: string
}

type OrgRequestRow = {
  id: string
  handle: string
  contact: string
  note: string | null
  payload: string
  owner_id: string | null
  status: OrgRequestStatus
  decided_at: string | null
  decision_note: string | null
  profile_id: string | null
  claim_kind: ProfileKind | null
  claim_display_name: string | null
  created_at: string
  updated_at: string
}

/**
 * Every read joins the profile table on the handle, because a request is only
 * decidable next to the answer to "is this handle already someone's?".
 */
const SELECT = `
  SELECT r.*,
         p.kind         AS claim_kind,
         p.display_name AS claim_display_name
    FROM org_request r
    LEFT JOIN profile p ON p.handle = r.handle`

function toOrgRequest(row: OrgRequestRow): OrgRequest {
  return {
    id: row.id,
    handle: row.handle,
    contact: row.contact,
    note: row.note,
    // Written by this module from a validated value, so a parse failure is a
    // bug rather than input. An empty draft still renders; it does not throw.
    profile: parsePayload(row.payload, row.handle),
    ownerId: row.owner_id,
    status: row.status,
    decidedAt: row.decided_at,
    decisionNote: row.decision_note,
    profileId: row.profile_id,
    claimedBy:
      row.claim_kind === null
        ? null
        : {
            handle: row.handle,
            kind: row.claim_kind,
            displayName: row.claim_display_name ?? row.handle,
          },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function parsePayload(raw: string, handle: string): ProfileCreate {
  try {
    return JSON.parse(raw) as ProfileCreate
  } catch {
    return { handle, kind: 'ORG', displayName: handle, joinedOn: '' }
  }
}

export async function insertOrgRequest(
  db: D1Database,
  input: OrgRequestCreate,
  ownerId: string,
  now = new Date().toISOString(),
): Promise<OrgRequest> {
  const id = crypto.randomUUID()

  await db
    .prepare(
      `INSERT INTO org_request (
         id, handle, contact, note, payload, owner_id, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
    )
    .bind(
      id,
      input.profile.handle,
      input.contact,
      input.note,
      JSON.stringify(input.profile),
      ownerId,
      now,
      now,
    )
    .run()

  // Re-read rather than RETURNING: the join is what makes the record complete.
  const created = await findOrgRequestById(db, id)
  return created!
}

export async function findOrgRequestById(db: D1Database, id: string): Promise<OrgRequest | null> {
  const row = await db.prepare(`${SELECT} WHERE r.id = ?`).bind(id).first<OrgRequestRow>()
  return row ? toOrgRequest(row) : null
}

/** Oldest first — a queue, not a feed. `status` omitted lists everything. */
export async function listOrgRequests(
  db: D1Database,
  status?: OrgRequestStatus,
): Promise<OrgRequest[]> {
  const query = status
    ? db.prepare(`${SELECT} WHERE r.status = ? ORDER BY r.created_at`).bind(status)
    : db.prepare(`${SELECT} ORDER BY r.status = 'PENDING' DESC, r.created_at`)

  const { results } = await query.all<OrgRequestRow>()
  return results.map(toOrgRequest)
}

function decide(
  db: D1Database,
  id: string,
  status: OrgRequestStatus,
  note: string | null,
  profileId: string | null,
  now: string,
): D1PreparedStatement {
  // `WHERE status = 'PENDING'` is the whole concurrency story: two admins (or
  // two clicks) racing the same request means the second one changes no rows
  // and is reported as already decided.
  return db
    .prepare(
      `UPDATE org_request
          SET status = ?, decision_note = ?, profile_id = ?, decided_at = ?, updated_at = ?
        WHERE id = ? AND status = 'PENDING'`,
    )
    .bind(status, note, profileId, now, now, id)
}

export type DecideResult =
  | { ok: true; request: OrgRequest; profile: Profile | null; replayed?: boolean }
  | { ok: false; reason: 'NOT_PENDING' | 'HANDLE_TAKEN' | 'RELEASE_TAKEN' | 'OWNER_LINKED' }

/** The answer a replayed approval gets: the org exists, so say so again. */
async function replayApproved(
  db: D1Database,
  request: OrgRequest,
): Promise<DecideResult | null> {
  if (request.status !== 'APPROVED' || !request.profileId) return null
  const profile = await findProfileById(db, request.profileId)
  return profile ? { ok: true, request, profile, replayed: true } : null
}

export async function rejectOrgRequest(
  db: D1Database,
  id: string,
  note: string | null,
  now = new Date().toISOString(),
): Promise<DecideResult> {
  const result = await decide(db, id, 'REJECTED', note, null, now).run()
  if ((result.meta.changes ?? 0) === 0) return { ok: false, reason: 'NOT_PENDING' }

  return { ok: true, request: (await findOrgRequestById(db, id))!, profile: null }
}

/**
 * Creates the org, and moves the incumbent out of the way if the admin said to.
 *
 * The rename is the only place in the codebase where a handle moves — the
 * public API treats it as immutable, and it stays that way. Here it is the
 * point: the handle went to an individual first, the admin decided that was
 * impersonation, and the org gets it. The incumbent is renamed rather than
 * deleted, so nothing they wrote is destroyed by a moderation call.
 */
export async function approveOrgRequest(
  db: D1Database,
  id: string,
  releaseTo: string | null,
  note: string | null,
  now = new Date().toISOString(),
): Promise<DecideResult> {
  const request = await findOrgRequestById(db, id)
  if (!request) return { ok: false, reason: 'NOT_PENDING' }
  // A retry after a lost response is the same decision, not a second one: the
  // org is already there, so return it instead of a 409 the admin would read
  // as "something went wrong". A rejected request stays NOT_PENDING.
  const replay = await replayApproved(db, request)
  if (replay) return replay
  if (request.status !== 'PENDING') return { ok: false, reason: 'NOT_PENDING' }

  if (request.claimedBy && releaseTo === null) return { ok: false, reason: 'HANDLE_TAKEN' }
  if (releaseTo !== null && request.claimedBy === null) {
    // Nothing to move. Approving is still the right answer, so this is not an
    // error — the transfer simply does not happen.
    releaseTo = null
  }

  const statements: D1PreparedStatement[] = []
  if (releaseTo !== null) {
    // Checked before the batch only so the admin gets told *which* handle was
    // the problem. The transaction is still what guarantees it. `isHandleTaken`
    // covers aliases too: a renamed profile's old URL must not be handed to
    // somebody else, even by moderation.
    if (await isHandleTaken(db, releaseTo)) return { ok: false, reason: 'RELEASE_TAKEN' }

    statements.push(
      db
        .prepare(
          `UPDATE profile
              SET handle = ?, rev = rev + 1, updated_at = ?
            WHERE handle = ?`,
        )
        .bind(releaseTo, now, request.handle),
    )
  }

  const profileId = crypto.randomUUID()
  statements.push(
    insertProfileStatement(
      db,
      { ...request.profile, handle: request.handle, kind: 'ORG' },
      profileId,
      now,
      request.ownerId,
    ),
    decide(db, id, 'APPROVED', note, profileId, now),
  )

  let inserted: ProfileRow | undefined
  try {
    const results = await db.batch<ProfileRow>(statements)
    inserted = results[statements.length - 2].results[0]
  } catch (error) {
    const message = String((error as Error)?.message ?? '')

    // Another admin (or a retry) may have committed the same approval while
    // this one was in flight. The batch rolled back, but the decision exists,
    // so answer with it rather than with a conflict.
    const current = await findOrgRequestById(db, id)
    if (current) {
      const replay = await replayApproved(db, current)
      if (replay) return replay
    }

    if (/UNIQUE constraint failed: profile\.owner_id/i.test(message)) {
      return { ok: false, reason: 'OWNER_LINKED' }
    }
    if (!isUniqueViolation(error) && !/handle is an alias/i.test(message)) {
      // The requester's wallet is already linked to another profile (F-022),
      // and one wallet may not control two. Reported rather than thrown so the
      // admin can act on it.
      if (/wallet is linked to another profile/i.test(message)) {
        return { ok: false, reason: 'OWNER_LINKED' }
      }
      throw error
    }
    // One transaction, so nothing was written. Both handles were free a moment
    // ago, which leaves a claim that landed in between -- or an alias that the
    // pre-checks above cannot see in `claimedBy`.
    return { ok: false, reason: 'HANDLE_TAKEN' }
  }

  return {
    ok: true,
    request: (await findOrgRequestById(db, id))!,
    profile: toProfile(inserted),
  }
}
