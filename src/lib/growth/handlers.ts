/**
 * The request half of the growth features: framework-free handlers that take
 * a D1Database and a Request, so every endpoint is exercisable without
 * booting the Astro worker. The files under src/pages/api do nothing but wire
 * bindings into these.
 *
 * Two gate styles, matching the rest of the API:
 *
 * - Member handlers authenticate the wallet themselves and then look up the
 *   profile it owns. No profile id ever comes from a request body, so "acts
 *   for somebody else" is not a check that could be forgotten.
 * - Admin handlers authenticate nothing: /api/admin/* is refused by
 *   src/middleware.ts unless Cloudflare Access verified the caller.
 *
 * Every write validates its body here and every row is addressed together
 * with its owner, so a guessed id from another profile is a 404 rather than a
 * read or a write.
 */

import { apiError, invalidBody, json, noContent, notFound, readJsonBody } from '../api/http'
import { findProfileByHandle, findProfileByOwnerId, type Profile } from '../db/profile'
import { resolveAuthenticatedWallet } from '../auth/ownership'
import type { SessionConfig } from '../auth/session'
import type { KvLike } from '../security/kv'
import { normalizeHandle } from '../validation/handle'
import {
  countActiveFeatured,
  findFeatured,
  listFeatured,
  MAX_FEATURED_ACTIVE,
  MAX_FEATURED_BLURB,
  removeFeatured,
  updateFeatured,
  upsertFeatured,
} from './featured'
import {
  createShortLink,
  deleteShortLink,
  listShortLinks,
  parseShortTarget,
  updateShortLink,
} from './links'
import { referralSummary } from './referral'
import { isPremiumTheme } from '../sheet/appearance'
import {
  createPendingThemePurchase,
  listThemeOwnership,
  themeOptions,
} from './themes'
import {
  countWaitlist,
  enforceWaitlistRateLimit,
  insertWaitlist,
  listWaitlist,
  parseWaitlistBody,
} from './waitlist'

/* ── Shared identity ──────────────────────────────────────────────────── */

type Identity =
  | { ok: true; profile: Profile; wallet: string }
  | { ok: false; response: Response }

/**
 * A valid session proves which wallet is asking; owning a profile is what
 * makes it somebody who can have links, themes or referrals. Ownerless
 * profiles never reach here because the lookup is by owner.
 */
async function requireIdentity(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Identity> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth

  const profile = await findProfileByOwnerId(db, auth.wallet.walletAddress)
  if (!profile) {
    return {
      ok: false,
      response: apiError(403, 'FORBIDDEN', 'Claim a Giftro handle before doing this.'),
    }
  }
  return { ok: true, profile, wallet: auth.wallet.walletAddress }
}

function linkError(reason: 'INVALID_CODE' | 'CODE_TAKEN' | 'TARGET_NOT_FOUND' | 'NOT_FOUND'): Response {
  switch (reason) {
    case 'INVALID_CODE':
      return invalidBody([{ field: 'code', reason: 'CHARSET' }])
    case 'CODE_TAKEN':
      return apiError(409, 'ALREADY_EXISTS', 'That code is already in use.')
    case 'TARGET_NOT_FOUND':
      return invalidBody([{ field: 'target', reason: 'NOT_FOUND' }])
    case 'NOT_FOUND':
      return notFound('link')
  }
}

/* ── F-103: referral summary ──────────────────────────────────────────── */

/** GET /api/referrals -- the owner's own code and how many profiles it brought. */
export async function handleReferralSummary(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const identity = await requireIdentity(db, request, config)
  if (!identity.ok) return identity.response
  return json(await referralSummary(db, identity.profile.id))
}

/* ── F-105: short links ───────────────────────────────────────────────── */

/** GET /api/links -- this profile's links, newest first. */
export async function handleListLinks(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const identity = await requireIdentity(db, request, config)
  if (!identity.ok) return identity.response
  return json({ links: await listShortLinks(db, identity.profile.id) })
}

/** POST /api/links { code?, target } */
export async function handleCreateLink(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const identity = await requireIdentity(db, request, config)
  if (!identity.ok) return identity.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response
  const source = body.body as Record<string, unknown>

  let code: string | null = null
  if (source.code !== undefined && source.code !== null) {
    if (typeof source.code !== 'string') {
      return invalidBody([{ field: 'code', reason: 'EXPECTED_STRING' }])
    }
    code = source.code
  }

  const parsed = parseShortTarget(source.target)
  if (!parsed.ok) return invalidBody([{ field: 'target', reason: parsed.reason }])

  const result = await createShortLink(db, {
    profileId: identity.profile.id,
    code,
    target: parsed.target,
    now: new Date().toISOString(),
  })
  return result.ok ? json(result.link, 201) : linkError(result.reason)
}

/** PATCH /api/links/:id { code?, target? } -- owner only, by row. */
export async function handleUpdateLink(
  db: D1Database,
  id: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const identity = await requireIdentity(db, request, config)
  if (!identity.ok) return identity.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response
  const source = body.body as Record<string, unknown>

  let code: string | null | undefined
  if (source.code !== undefined) {
    if (source.code !== null && typeof source.code !== 'string') {
      return invalidBody([{ field: 'code', reason: 'EXPECTED_STRING' }])
    }
    code = source.code as string | null
  }

  let target
  if (source.target !== undefined) {
    const parsed = parseShortTarget(source.target)
    if (!parsed.ok) return invalidBody([{ field: 'target', reason: parsed.reason }])
    target = parsed.target
  }

  const result = await updateShortLink(db, {
    id,
    profileId: identity.profile.id,
    code,
    target,
    now: new Date().toISOString(),
  })
  return result.ok ? json(result.link) : linkError(result.reason)
}

/** DELETE /api/links/:id */
export async function handleDeleteLink(
  db: D1Database,
  id: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const identity = await requireIdentity(db, request, config)
  if (!identity.ok) return identity.response
  return (await deleteShortLink(db, id, identity.profile.id)) ? noContent() : notFound('link')
}

/* ── F-107: premium themes ───────────────────────────────────────────── */

/** GET /api/themes -- the whole catalog with this profile's ownership. */
export async function handleListThemes(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const identity = await requireIdentity(db, request, config)
  if (!identity.ok) return identity.response
  const ownership = await listThemeOwnership(db, identity.profile.id)
  return json({ themes: themeOptions(ownership) })
}

/**
 * POST /api/themes/:id/purchase
 *
 * Creates the honest PENDING_PAYMENT record and nothing else. There is no
 * payment step wired yet, so this endpoint can never return OWNED unless a row
 * was already paid by a real verifier.
 */
export async function handlePurchaseTheme(
  db: D1Database,
  themeId: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const identity = await requireIdentity(db, request, config)
  if (!identity.ok) return identity.response

  if (!isPremiumTheme(themeId)) {
    return invalidBody([{ field: 'theme', reason: 'NOT_ALLOWED' }])
  }

  const ownership = await createPendingThemePurchase(db, {
    profileId: identity.profile.id,
    themeId: themeId as Parameters<typeof createPendingThemePurchase>[1]['themeId'],
    now: new Date().toISOString(),
  })

  return json(
    { themeId: ownership.themeId, status: ownership.status, priceCents: ownership.priceCents },
    201,
  )
}

/* ── F-106: featured placement ───────────────────────────────────────── */

/** GET /api/featured -- the public strip: active rows only. */
export async function handleListFeatured(db: D1Database): Promise<Response> {
  return json({ featured: await listFeatured(db, { activeOnly: true, limit: MAX_FEATURED_ACTIVE }) })
}

/** GET /api/admin/featured -- every row, active or not, for curation. */
export async function handleAdminListFeatured(db: D1Database): Promise<Response> {
  return json({ featured: await listFeatured(db, { limit: 100 }) })
}

function parseFeaturedFields(
  source: Record<string, unknown>,
): { blurb?: string | null; sort?: number; sponsored?: boolean; active?: boolean } | Response {
  const patch: { blurb?: string | null; sort?: number; sponsored?: boolean; active?: boolean } = {}

  if (source.blurb !== undefined) {
    if (source.blurb !== null && typeof source.blurb !== 'string') {
      return invalidBody([{ field: 'blurb', reason: 'EXPECTED_STRING' }])
    }
    const blurb = typeof source.blurb === 'string' ? source.blurb.trim() : null
    if (blurb !== null && blurb.length > MAX_FEATURED_BLURB) {
      return invalidBody([{ field: 'blurb', reason: 'TOO_LONG' }])
    }
    patch.blurb = blurb || null
  }

  if (source.sort !== undefined) {
    if (typeof source.sort !== 'number' || !Number.isInteger(source.sort)) {
      return invalidBody([{ field: 'sort', reason: 'NOT_AN_INTEGER' }])
    }
    if (source.sort < -1000 || source.sort > 1000) {
      return invalidBody([{ field: 'sort', reason: 'OUT_OF_RANGE' }])
    }
    patch.sort = source.sort
  }

  for (const field of ['sponsored', 'active'] as const) {
    if (source[field] === undefined) continue
    if (typeof source[field] !== 'boolean') {
      return invalidBody([{ field, reason: 'EXPECTED_BOOLEAN' }])
    }
    patch[field] = source[field] as boolean
  }

  return patch
}

/** POST /api/admin/featured { handle, blurb?, sort?, sponsored?, active? } */
export async function handleAdminUpsertFeatured(
  db: D1Database,
  request: Request,
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response
  const source = body.body as Record<string, unknown>

  if (typeof source.handle !== 'string') {
    return invalidBody([{ field: 'handle', reason: 'REQUIRED' }])
  }
  const profile = await findProfileByHandle(db, normalizeHandle(source.handle))
  if (!profile) return invalidBody([{ field: 'handle', reason: 'NOT_FOUND' }])

  const fields = parseFeaturedFields(source)
  if (fields instanceof Response) return fields

  const existing = await findFeatured(db, profile.id)
  const active = fields.active ?? existing?.active ?? true
  if (active && !existing?.active && (await countActiveFeatured(db)) >= MAX_FEATURED_ACTIVE) {
    return apiError(409, 'ALREADY_EXISTS', `At most ${MAX_FEATURED_ACTIVE} active placements.`)
  }

  await upsertFeatured(db, {
    profileId: profile.id,
    blurb: fields.blurb ?? existing?.blurb ?? null,
    sort: fields.sort ?? existing?.sort ?? 0,
    sponsored: fields.sponsored ?? existing?.sponsored ?? false,
    active,
    now: new Date().toISOString(),
  })

  return json(await findFeatured(db, profile.id), existing ? 200 : 201)
}

/** PATCH /api/admin/featured/:profileId */
export async function handleAdminUpdateFeatured(
  db: D1Database,
  profileId: string,
  request: Request,
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response
  const fields = parseFeaturedFields(body.body as Record<string, unknown>)
  if (fields instanceof Response) return fields

  const existing = await findFeatured(db, profileId)
  if (!existing) return notFound('featured profile')

  if (fields.active === true && !existing.active) {
    if ((await countActiveFeatured(db)) >= MAX_FEATURED_ACTIVE) {
      return apiError(409, 'ALREADY_EXISTS', `At most ${MAX_FEATURED_ACTIVE} active placements.`)
    }
  }

  const entry = await updateFeatured(db, profileId, fields, new Date().toISOString())
  return entry ? json(entry) : notFound('featured profile')
}

/** DELETE /api/admin/featured/:profileId */
export async function handleAdminRemoveFeatured(
  db: D1Database,
  profileId: string,
): Promise<Response> {
  return (await removeFeatured(db, profileId)) ? noContent() : notFound('featured profile')
}

/* ── F-114: waitlist ─────────────────────────────────────────────────── */

/**
 * POST /api/waitlist { contact, note? }
 *
 * The answer is the same whether the contact was new or already listed: the
 * endpoint is public, and "already on the list" is an email-enumeration oracle.
 * The row's insert result is only for tests and logs.
 */
export async function handleCreateWaitlist(
  db: D1Database,
  request: Request,
  store: KvLike,
): Promise<Response> {
  const limited = await enforceWaitlistRateLimit(store, request)
  if (limited) return limited

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseWaitlistBody(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  await insertWaitlist(db, {
    id: crypto.randomUUID(),
    email: parsed.value.email,
    wallet: parsed.value.wallet,
    note: parsed.value.note,
    createdAt: new Date().toISOString(),
  })

  return json({ status: 'queued' }, 202)
}

/** GET /api/admin/waitlist?limit= -- the list the admin dashboard shows. */
export async function handleAdminListWaitlist(db: D1Database, url: URL): Promise<Response> {
  const raw = Number(url.searchParams.get('limit') ?? '200')
  const limit = Number.isFinite(raw) ? Math.min(500, Math.max(1, Math.trunc(raw))) : 200
  const [entries, total] = await Promise.all([listWaitlist(db, limit), countWaitlist(db)])
  return json({ entries, total })
}
