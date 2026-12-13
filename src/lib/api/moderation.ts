/**
 * Moderation endpoints: reporting, blocking, and the admin queue.
 *
 * Two gates, in two different places, deliberately:
 *
 * - The REPORT and BLOCK handlers authenticate the wallet themselves
 *   (`requireModerationIdentity`), because they are public API surface and
 *   must work without Cloudflare Access.
 * - The ADMIN handlers authenticate nothing: they live under `/api/admin`,
 *   which `src/middleware.ts` refuses unless Access verified the caller. The
 *   actor's email is handed in from the middleware via `locals`, and it is the
 *   only thing written to `resolved_by` / `admin_audit`.
 */

import { resolveAuthenticatedWallet } from '../auth/ownership'
import type { SessionConfig } from '../auth/session'
import { findProfileByHandle, findProfileByOwnerId, type Profile } from '../db/profile'
import {
  decideReport,
  deleteBlock,
  insertBlock,
  insertReport,
  listAdminAudit,
  listBlockedProfiles,
  listReports,
  type ModerationReport,
} from '../db/moderation'
import { parseBlockTarget } from '../moderation/block'
import {
  REPORT_STATUSES,
  parseReportCreate,
  parseReportDecision,
  type ReportStatus,
} from '../moderation/report'
import { normalizeHandle } from '../validation/handle'
import { apiError, invalidBody, json, noContent, notFound, readJsonBody } from './http'

type ModerationIdentity =
  | { ok: true; profile: Profile; wallet: string }
  | { ok: false; response: Response }

/**
 * A valid session is necessary but not sufficient: reports and blocks hang off
 * a profile, not a wallet. An ownerless profile does not count here either --
 * only the wallet that owns one can act as it.
 */
async function requireModerationIdentity(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<ModerationIdentity> {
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

/* ── Reports ───────────────────────────────────────────────────────────── */

export async function handleCreateReport(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const identity = await requireModerationIdentity(db, request, config)
  if (!identity.ok) return identity.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseReportCreate(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  // Lookup normalises but does not validate: an unusable handle is a 404 like
  // any other miss, matching /api/profile/:handle.
  const subject = await findProfileByHandle(db, normalizeHandle(parsed.value.handle))
  if (!subject) return notFound('profile')

  if (subject.id === identity.profile.id) {
    return invalidBody([{ field: 'handle', reason: 'SELF' }])
  }

  const result = await insertReport(db, {
    subjectProfileId: subject.id,
    reporterProfileId: identity.profile.id,
    reason: parsed.value.reason,
    note: parsed.value.note,
  })

  if (!result.ok) {
    return apiError(409, 'ALREADY_EXISTS', 'You already have an open report about this profile.')
  }

  // Reports are between the reporter and the admins; nothing here is public,
  // so the response is just the row the reporter's own client needs.
  return json(result.report, 201)
}

/* ── Blocks ────────────────────────────────────────────────────────────── */

export async function handleListBlocks(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const identity = await requireModerationIdentity(db, request, config)
  if (!identity.ok) return identity.response

  return json({ blocked: await listBlockedProfiles(db, identity.profile.id) })
}

export async function handleBlockProfile(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const identity = await requireModerationIdentity(db, request, config)
  if (!identity.ok) return identity.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseBlockTarget(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const target = await findProfileByHandle(db, normalizeHandle(parsed.value.handle))
  if (!target) return notFound('profile')

  if (target.id === identity.profile.id) {
    return invalidBody([{ field: 'handle', reason: 'SELF' }])
  }

  await insertBlock(db, identity.profile.id, target.id)
  return json({ blocked: true, handle: target.handle })
}

export async function handleUnblockProfile(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const identity = await requireModerationIdentity(db, request, config)
  if (!identity.ok) return identity.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseBlockTarget(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const target = await findProfileByHandle(db, normalizeHandle(parsed.value.handle))
  if (!target) return notFound('profile')

  await deleteBlock(db, identity.profile.id, target.id)
  return noContent()
}

/* ── Admin queue ───────────────────────────────────────────────────────── */

export async function handleListReports(db: D1Database, url: URL): Promise<Response> {
  const status = url.searchParams.get('status')
  if (status !== null && !REPORT_STATUSES.includes(status as ReportStatus)) {
    return invalidBody([{ field: 'status', reason: 'NOT_ALLOWED' }])
  }

  const reports = await listReports(db, (status as ReportStatus | null) ?? undefined)
  return json({ reports })
}

/**
 * Resolve or dismiss one report. `actor` is the verified Access identity from
 * the middleware ('dev' under the local bypass), never the request body: an
 * admin must not be able to name somebody else as the decider.
 */
export async function handleDecideReport(
  db: D1Database,
  id: string,
  request: Request,
  actor: string | null,
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseReportDecision(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const status = parsed.value.decision === 'RESOLVE' ? 'RESOLVED' : 'DISMISSED'
  const result = await decideReport(db, id, {
    status,
    resolution: parsed.value.resolution,
    actor,
  })

  if (!result.ok) {
    return result.reason === 'NOT_FOUND'
      ? notFound('report')
      : apiError(409, 'ALREADY_DECIDED', 'That report was already decided.')
  }

  return json(result.report)
}

/* ── Audit ─────────────────────────────────────────────────────────────── */

export async function handleListAdminAudit(db: D1Database, url: URL): Promise<Response> {
  const raw = url.searchParams.get('limit')
  const limit = raw === null ? undefined : Number(raw)

  if (limit !== undefined && (!Number.isFinite(limit) || limit <= 0)) {
    return invalidBody([{ field: 'limit', reason: 'NOT_ALLOWED' }])
  }

  return json({ entries: await listAdminAudit(db, limit) })
}

export type { ModerationReport }
