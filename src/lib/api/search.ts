import { isHandleTaken } from '../db/profile'
import { searchProfiles } from '../db/search'
import { normalizeHandle, validateHandle } from '../validation/handle'
import { json } from './http'

const MAX_RESULTS = 8

/** `GET /api/search?q=` — public, and returns slim rows rather than whole profiles. */
export async function handleSearchProfiles(db: D1Database, request: Request): Promise<Response> {
  const query = new URL(request.url).searchParams.get('q') ?? ''
  const results = await searchProfiles(db, query, MAX_RESULTS)
  return json({ results })
}

/**
 * `GET /api/handle/:handle` — reuses `validateHandle` rather than restating
 * its rules, so this always agrees with what `POST /api/profile` then does.
 * Always 200: an unusable handle is a fact about the handle, not an error.
 */
export async function handleCheckHandle(db: D1Database, rawHandle: string): Promise<Response> {
  const check = validateHandle(rawHandle)

  if (!check.ok) {
    return json({
      handle: normalizeHandle(rawHandle),
      valid: false,
      reason: check.reason,
      available: false,
    })
  }

  const taken = await isHandleTaken(db, check.handle)
  return json({ handle: check.handle, valid: true, available: !taken })
}
