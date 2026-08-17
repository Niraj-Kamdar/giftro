import type { SessionConfig } from '../auth/session'
import { requireProfileOwner, resolveAuthenticatedWallet } from '../auth/ownership'
import {
  deleteProfileByHandle,
  findProfileByHandle,
  findProfileByOwnerId,
  insertProfile,
  updateProfileByHandle,
} from '../db/profile'
import { normalizeHandle } from '../validation/handle'
import { parseProfileCreate, parseProfilePatch } from '../validation/profile'
import { apiError, invalidBody, json, noContent, notFound, readJsonBody } from './http'

/**
 * Framework-free handlers: they take a `D1Database` rather than reaching for a
 * binding, so the whole request path is exercisable in tests without booting
 * the Astro worker. The files under `src/pages/api` do nothing but wire `env.DB`
 * into these.
 *
 * Lookups normalise the incoming handle but do not validate it — a request for
 * a charset-invalid or reserved handle should 404 like any other miss, not 400.
 */

export async function handleCreateProfile(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth.response

  // One profile per wallet — a second POST from the same wallet is a mistake
  // to report, not a second sheet to create.
  if (await findProfileByOwnerId(db, auth.wallet.walletAddress)) {
    return apiError(409, 'ALREADY_HAS_PROFILE', 'This wallet already owns a profile.')
  }

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseProfileCreate(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const result = await insertProfile(db, parsed.value, auth.wallet.walletAddress)
  if (!result.ok) {
    return apiError(409, 'HANDLE_TAKEN', `The handle "${parsed.value.handle}" is already taken.`)
  }

  return json(result.profile, 201, {
    location: `/api/profile/${result.profile.handle}`,
  })
}

export async function handleGetProfile(db: D1Database, handle: string): Promise<Response> {
  const profile = await findProfileByHandle(db, normalizeHandle(handle))
  return profile ? json(profile) : notFound('profile')
}

export async function handlePatchProfile(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const existing = await findProfileByHandle(db, normalizeHandle(handle))
  if (!existing) return notFound('profile')

  const owned = await requireProfileOwner(db, existing, request, config)
  if (!owned.ok) return owned.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseProfilePatch(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const profile = await updateProfileByHandle(db, owned.profile.handle, parsed.value)
  return profile ? json(profile) : notFound('profile')
}

export async function handleDeleteProfile(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const existing = await findProfileByHandle(db, normalizeHandle(handle))
  if (!existing) return notFound('profile')

  const owned = await requireProfileOwner(db, existing, request, config)
  if (!owned.ok) return owned.response

  const deleted = await deleteProfileByHandle(db, owned.profile.handle)
  return deleted ? noContent() : notFound('profile')
}
