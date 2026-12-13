/**
 * The public versioned API: `/api/v1`, read-only, bearer-authenticated.
 *
 * These handlers wrap the SAME db-layer reads the browser API already uses --
 * `handleListProfiles`, `handleGetProfile`, `handleSearchProfiles`,
 * `handleGetBadge` -- rather than restating their SQL. What v1 adds is the
 * gate (API key, scope, per-key rate limit) and a stable, versioned path for
 * consumers that are not our own frontend.
 *
 * The response bodies are the existing envelopes on purpose: `{profiles,
 * total}`, a `Profile`, `{results, total, page, pageSize, pageCount}`, the
 * error shape. A client written against `/api` can move to `/api/v1` and only
 * add a header.
 */

import {
  requireApiKey,
  type ApiKeyAuth,
  type ApiKeyAuthOptions,
  type ApiScope,
} from '../auth/apiKey'
import {
  findProfileByHandle,
  type Profile,
} from '../db/profile'
import { listBadgesByIssuer, listBadgesByProfileId, isProfileVerified } from '../db/badge'
import { normalizeHandle } from '../validation/handle'
import { handleGetBadge } from './badge'
import { json, notFound } from './http'
import { handleGetProfile, handleListProfiles } from './profile'
import { handleSearchProfiles } from './search'

export type V1Options = ApiKeyAuthOptions

/**
 * One request through the gate. The rate-limit headers are set on the
 * handler's own response, so a success says how much budget is left and a
 * refusal already carried them from `requireApiKey`.
 */
async function authorized(
  db: D1Database,
  request: Request,
  options: V1Options,
  scope: ApiScope,
  handler: (auth: ApiKeyAuth) => Promise<Response>,
): Promise<Response> {
  const result = await requireApiKey(db, request, scope, options)
  if (!result.ok) return result.response

  const response = await handler(result.auth)
  response.headers.set('x-ratelimit-limit', String(result.auth.limit))
  response.headers.set('x-ratelimit-remaining', String(result.auth.remaining))
  return response
}

/** `GET /api/v1/profiles` -- the directory page (kind, q, page, pageSize). */
export async function handleV1ListProfiles(
  db: D1Database,
  request: Request,
  options: V1Options = {},
): Promise<Response> {
  return authorized(db, request, options, 'profiles:read', () =>
    handleListProfiles(db, new URL(request.url)),
  )
}

/** `GET /api/v1/profiles/{handle}` -- one full sheet. */
export async function handleV1GetProfile(
  db: D1Database,
  handle: string,
  request: Request,
  options: V1Options = {},
): Promise<Response> {
  return authorized(db, request, options, 'profiles:read', () => handleGetProfile(db, handle))
}

/** `GET /api/v1/profiles/{handle}/badges` -- the claimed badge wall, no claim codes. */
export async function handleV1ProfileBadges(
  db: D1Database,
  handle: string,
  request: Request,
  options: V1Options = {},
): Promise<Response> {
  return authorized(db, request, options, 'badges:read', async () => {
    const profile = await findProfileByHandle(db, normalizeHandle(handle))
    if (!profile) return notFound('profile')
    return json({ badges: await listBadgesByProfileId(db, profile.id) })
  })
}

/** `GET /api/v1/badges/{id}` -- the public badge detail (never the claim code). */
export async function handleV1GetBadge(
  db: D1Database,
  id: string,
  request: Request,
  options: V1Options = {},
): Promise<Response> {
  return authorized(db, request, options, 'badges:read', () => handleGetBadge(db, id))
}

/** `GET /api/v1/orgs` -- the ORG half of the directory. */
export async function handleV1ListOrgs(
  db: D1Database,
  request: Request,
  options: V1Options = {},
): Promise<Response> {
  const url = new URL(request.url)
  url.searchParams.set('kind', 'ORG')
  return authorized(db, request, options, 'orgs:read', () => handleListProfiles(db, url))
}

export type OrgPublicBadge = {
  id: string
  kind: string
  templateName: string
  recipientHandle: string | null
  recipientDisplayName: string | null
  status: string
  issuedAt: string
}

/**
 * The issuer's badges, projected field by field. `listBadgesByIssuer` returns
 * the console's rows, which include the claim code and the private note; a
 * public endpoint must never spread that object.
 */
function toPublicOrgBadges(badges: Awaited<ReturnType<typeof listBadgesByIssuer>>): OrgPublicBadge[] {
  return badges.map((badge) => ({
    id: badge.id,
    kind: badge.kind,
    templateName: badge.templateName,
    recipientHandle: badge.recipientHandle,
    recipientDisplayName: badge.recipientDisplayName,
    status: badge.status,
    issuedAt: badge.issuedAt,
  }))
}

/** `GET /api/v1/orgs/{handle}` -- the org sheet plus its verified mark and issued badges. */
export async function handleV1GetOrg(
  db: D1Database,
  handle: string,
  request: Request,
  options: V1Options = {},
): Promise<Response> {
  return authorized(db, request, options, 'orgs:read', async () => {
    const profile: Profile | null = await findProfileByHandle(db, normalizeHandle(handle))
    if (!profile || profile.kind !== 'ORG') return notFound('org')

    const [verified, badges] = await Promise.all([
      isProfileVerified(db, profile.id),
      listBadgesByIssuer(db, profile.id),
    ])

    return json({ profile, verified, badges: toPublicOrgBadges(badges) })
  })
}

/** `GET /api/v1/search` -- same parameters and ranking as `/api/search`. */
export async function handleV1Search(
  db: D1Database,
  request: Request,
  options: V1Options = {},
): Promise<Response> {
  return authorized(db, request, options, 'search:read', () =>
    handleSearchProfiles(db, request),
  )
}
