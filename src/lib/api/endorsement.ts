/**
 * Endorsement endpoints.
 *
 * Three writes, three different owners, and each gate is in the handler that
 * performs it -- never only in the UI:
 *
 * - create: a signed-in wallet that owns a profile is the endorser. The
 *   endorser is resolved from the session cookie, never from the body.
 * - delete: only the endorser.
 * - hide: only the target.
 *
 * The reads are public: a sheet is public, and so is what people wrote on it.
 */

import type { SessionConfig } from '../auth/session'
import { resolveAuthenticatedWallet } from '../auth/ownership'
import { findProfileByHandle, findProfileByOwnerId, type Profile } from '../db/profile'
import {
  deleteEndorsementByEndorser,
  findEndorsementById,
  insertEndorsement,
  listEndorsementsForTarget,
  setEndorsementHidden,
} from '../db/endorsement'
import {
  parseEndorsementCreate,
  parseEndorsementVisibility,
} from '../validation/endorsement'
import { normalizeHandle } from '../validation/handle'
import { apiError, invalidBody, json, noContent, notFound, readJsonBody, runWrite } from './http'

type Viewer = { ok: true; profile: Profile } | { ok: false; response: Response }

/**
 * A session is necessary but not sufficient: an endorsement is written *by a
 * profile*, so the wallet has to own one. `findProfileByOwnerId` accepts a
 * linked wallet too, matching every other owner-gated write.
 */
async function requireViewer(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Viewer> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth

  const profile = await findProfileByOwnerId(db, auth.wallet.walletAddress)
  if (!profile) {
    return {
      ok: false,
      response: apiError(403, 'FORBIDDEN', 'Claim a Giftro handle before doing this.'),
    }
  }

  return { ok: true, profile }
}

/** `GET /api/profile/:handle/endorsements` -- public, visible ones only. */
export async function handleListEndorsements(
  db: D1Database,
  handle: string,
): Promise<Response> {
  const target = await findProfileByHandle(db, normalizeHandle(handle))
  if (!target) return notFound('profile')

  return json({ endorsements: await listEndorsementsForTarget(db, target.id) })
}

/**
 * `POST /api/profile/:handle/endorsements` with `{ body }`.
 *
 * The target is the handle in the path; the endorser is the session's profile.
 * Both are server-resolved, so a body field cannot name either end.
 */
export async function handleCreateEndorsement(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const viewer = await requireViewer(db, request, config)
  if (!viewer.ok) return viewer.response

  const target = await findProfileByHandle(db, normalizeHandle(handle))
  if (!target) return notFound('profile')

  if (target.id === viewer.profile.id) {
    return invalidBody([{ field: 'handle', reason: 'SELF' }])
  }

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseEndorsementCreate(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const written = await runWrite(() =>
    insertEndorsement(db, {
      endorserProfileId: viewer.profile.id,
      targetProfileId: target.id,
      body: parsed.value.body,
    }),
  )
  if (!written.ok) return written.response

  if (!written.value.ok) {
    return apiError(409, 'ALREADY_EXISTS', 'You have already endorsed this giftro.')
  }

  return json(written.value.endorsement, 201)
}

/** `DELETE /api/endorsement/:id` -- the endorser taking their own words back. */
export async function handleDeleteEndorsement(
  db: D1Database,
  id: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const viewer = await requireViewer(db, request, config)
  if (!viewer.ok) return viewer.response

  const existing = await findEndorsementById(db, id)
  if (!existing) return notFound('endorsement')

  if (existing.endorserProfileId !== viewer.profile.id) {
    return apiError(403, 'FORBIDDEN', 'Only the profile that wrote this can delete it.')
  }

  const removed = await deleteEndorsementByEndorser(db, id, viewer.profile.id)
  return removed ? noContent() : notFound('endorsement')
}

/**
 * `PATCH /api/endorsement/:id` with `{ hidden }` -- the target's decision.
 * Hiding keeps the row (and the pair's uniqueness); the author cannot
 * re-post around it.
 */
export async function handleHideEndorsement(
  db: D1Database,
  id: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const viewer = await requireViewer(db, request, config)
  if (!viewer.ok) return viewer.response

  const existing = await findEndorsementById(db, id)
  if (!existing) return notFound('endorsement')

  if (existing.targetProfileId !== viewer.profile.id) {
    return apiError(403, 'FORBIDDEN', 'Only the profile this is about can hide it.')
  }

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseEndorsementVisibility(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const changed = await setEndorsementHidden(
    db,
    id,
    viewer.profile.id,
    parsed.value.hidden,
  )

  // Idempotent: asking for the state it is already in is a success. Only a row
  // that vanished underneath us is a 404.
  if (!changed && !(await findEndorsementById(db, id))) return notFound('endorsement')

  return json({ hidden: parsed.value.hidden })
}
