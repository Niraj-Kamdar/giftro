/**
 * Request handlers for profile analytics, framework-free so the whole path is
 * testable without booting Astro (the same split as `lib/api/*`).
 *
 * Two very different surfaces share this file:
 *
 * - The event endpoint is public and write-only. It is a beacon target, so it
 *   answers 204 to almost everything: a bot, an unknown handle and a successful
 *   write must look identical to the caller. It never echoes anything back.
 * - The summary endpoint is owner-only and read-only. It proves the session
 *   wallet owns the profile before returning aggregates, and a read never
 *   claims an ownerless profile the way a write does.
 */

import { apiError, invalidBody, json, noContent, notFound, readJsonBody } from '../api/http'
import { resolveAuthenticatedWallet } from '../auth/ownership'
import type { SessionConfig } from '../auth/session'
import { findProfileByHandle } from '../db/profile'
import { normalizeHandle } from '../validation/handle'
import { readAnalyticsSummary, recordAnalyticsEvent } from './db'
import {
  ANALYTICS_KINDS,
  analyticsSaltFromEnv,
  clientAddress,
  dayBucket,
  hostOf,
  isBotUserAgent,
  visitorHash,
  type AnalyticsKind,
  type AnalyticsSecrets,
} from './event'

export type AnalyticsOptions = {
  now?: Date
  /** `import.meta.env.DEV`, passed in so this module stays runtime-free. */
  dev?: boolean
}

type ParsedEvent = { handle: string; kind: AnalyticsKind; source: string | null }

function parseEvent(body: unknown): ParsedEvent | null {
  if (!body || typeof body !== 'object') return null

  const { handle, kind, source } = body as {
    handle?: unknown
    kind?: unknown
    source?: unknown
  }

  if (typeof handle !== 'string' || handle.length === 0 || handle.length > 64) return null
  if (typeof kind !== 'string' || !ANALYTICS_KINDS.includes(kind as AnalyticsKind)) return null
  if (source !== undefined && source !== null && typeof source !== 'string') return null

  // Long URLs are truncated rather than rejected: only the host survives, and
  // a beacon should never fail because a query string was long.
  return {
    handle,
    kind: kind as AnalyticsKind,
    source: typeof source === 'string' ? source.slice(0, 2048) : null,
  }
}

/**
 * Records one beacon. The caller's IP and user agent are read, hashed and then
 * dropped inside this function -- they are never bound into a statement.
 */
export async function handleRecordAnalyticsEvent(
  db: D1Database,
  request: Request,
  env: AnalyticsSecrets,
  options: AnalyticsOptions = {},
): Promise<Response> {
  const userAgent = request.headers.get('user-agent')

  // Before the body is read: there is nothing to parse for a bot, and no
  // reason to let one make the Worker do work.
  if (isBotUserAgent(userAgent)) return noContent()

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseEvent(body.body)
  if (!parsed) {
    return invalidBody([{ field: 'kind', reason: 'NOT_ALLOWED' }])
  }

  const profile = await findProfileByHandle(db, normalizeHandle(parsed.handle))
  // Same response as a recorded event: the endpoint must not become a handle
  // availability oracle (the sheet's 404 already is one, but this is a write
  // endpoint that anyone can hammer).
  if (!profile) return noContent()

  const salt = analyticsSaltFromEnv(env, options.dev ?? false)
  if (!salt) {
    console.warn('[analytics] no salt configured; event not recorded')
    return noContent()
  }

  const now = options.now ?? new Date()
  const day = dayBucket(now)
  const sourceHost = hostOf(parsed.source)

  await recordAnalyticsEvent(db, {
    profileId: profile.id,
    kind: parsed.kind,
    day,
    visitorHash: await visitorHash(salt, clientAddress(request), userAgent ?? '', day),
    // A view's referrer is where the visitor came from; a click's is where the
    // link went. Only the host of either is kept.
    referrerHost: parsed.kind === 'VIEW' ? sourceHost : null,
    targetHost: parsed.kind === 'LINK_CLICK' ? (sourceHost ?? '') : '',
    createdAt: now.toISOString(),
  })

  return noContent()
}

/**
 * The owner's aggregate view. Never public: the handle is public, the numbers
 * are not, and the ownership check is the only thing standing between them.
 */
export async function handleGetProfileAnalytics(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const profile = await findProfileByHandle(db, normalizeHandle(handle))
  if (!profile) return notFound('profile')

  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth.response

  // Deliberately not `requireProfileOwner`: that claims an ownerless profile,
  // and a GET must not mutate. Until somebody owns the sheet there is no owner
  // to show the numbers to.
  if (profile.ownerId === null || profile.ownerId !== auth.wallet.walletAddress) {
    return apiError(403, 'FORBIDDEN', "Only this profile's owner can see its analytics.")
  }

  const summary = await readAnalyticsSummary(db, profile.id)
  return json(summary, 200, { 'cache-control': 'private, no-store' })
}
