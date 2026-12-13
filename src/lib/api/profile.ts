import { revokeSessionsFor, type SessionConfig } from '../auth/session'
import { requireProfileOwner, resolveAuthenticatedWallet } from '../auth/ownership'
import {
  deleteProfileByHandle,
  findProfileByHandle,
  findProfileByOwnerId,
  insertProfile,
  listProfilesPage,
  updateProfileByHandle,
} from '../db/profile'
import { replaceProfileSkills } from '../db/skills'
import { normalizeHandle } from '../validation/handle'
import {
  parseProfileCreate,
  parseProfilePatch,
  PROFILE_KINDS,
  type ProfileKind,
} from '../validation/profile'
import { drainWebhookOutbox, type WebhookDeliveryOptions } from '../webhook/deliver'
import { enqueueProfileUpdated } from '../webhook/store'
import { apiError, invalidBody, json, noContent, notFound, readJsonBody, runWrite } from './http'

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

  // Skills are rows, not a column, so they are written after the profile they
  // hang off exists. A create that carries none skips the write entirely.
  const skills = parsed.value.skills
  if (skills && skills.length > 0) {
    await replaceProfileSkills(db, result.profile.id, skills)
  }

  return json({ ...result.profile, ...(skills ? { skills } : {}) }, 201, {
    location: `/api/profile/${result.profile.handle}`,
  })
}

const MAX_PAGE_SIZE = 100

export async function handleListProfiles(db: D1Database, url: URL): Promise<Response> {
  const kind = url.searchParams.get('kind')
  if (kind !== null && !PROFILE_KINDS.includes(kind as ProfileKind)) {
    return invalidBody([{ field: 'kind', reason: 'NOT_ALLOWED' }])
  }

  const page = Math.max(0, Number(url.searchParams.get('page') ?? '0') || 0)
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, Number(url.searchParams.get('pageSize') ?? '50') || 50),
  )
  const q = url.searchParams.get('q') ?? undefined

  const { profiles, total } = await listProfilesPage(db, {
    page,
    pageSize,
    q,
    kind: (kind as ProfileKind | null) ?? undefined,
  })

  return json({ profiles, total })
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
  delivery?: WebhookDeliveryOptions,
): Promise<Response> {
  const existing = await findProfileByHandle(db, normalizeHandle(handle))
  if (!existing) return notFound('profile')

  const owned = await requireProfileOwner(db, existing, request, config)
  if (!owned.ok) return owned.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseProfilePatch(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  // `skills` is not a column: it is split off here and written to its own
  // table, while the rest goes through the ordinary profile UPDATE.
  const { skills, ...patch } = parsed.value

  const profile = await updateProfileByHandle(db, owned.profile.handle, patch)
  if (!profile) return notFound('profile')

  if (skills !== undefined) {
    const written = await runWrite(() =>
      replaceProfileSkills(db, profile.id, skills),
    )
    if (!written.ok) return written.response
  }

  if (Object.keys(parsed.value).length > 0) {
    // An empty patch changed nothing, and the rev contract says it must not
    // look like an update to subscribers either.
    try {
      await enqueueProfileUpdated(db, profile)
    } catch {
      console.warn('[webhook] could not enqueue profile.updated')
    }
    await drainWebhookOutbox(db, delivery)
  }
  return json(skills !== undefined ? { ...profile, skills } : profile)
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
  if (!deleted) return notFound('profile')

  // The thing those cookies proved ownership of is gone. Revoke every session
  // for the wallet, not just this request's token: a second browser holding
  // one would otherwise keep a valid identity for a profile that no longer
  // exists. Best effort by design (see `revokeSessionsFor`).
  await revokeSessionsFor(config, owned.wallet.walletAddress)

  return noContent()
}
