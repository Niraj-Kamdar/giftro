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
  deleteSanctionsEntry,
  findReclaimCandidate,
  findReportById,
  insertBlock,
  insertReport,
  listAdminAudit,
  listBlockedProfiles,
  listReports,
  listSanctionsEntries,
  reclaimHandle,
  runRetentionSweep,
  updateReportEvidence,
  upsertSanctionsEntry,
  type ModerationReport,
  type ReclaimCandidate,
} from '../db/moderation'
import { parseBlockTarget } from '../moderation/block'
import {
  REPORT_STATUSES,
  MAX_EVIDENCE_LINKS,
  IMPERSONATION_OUTCOME_STATUS,
  parseReportCreate,
  parseReportDecision,
  parseReportEvidence,
  type ReportStatus,
} from '../moderation/report'
import {
  RECLAIM_REASONS,
  assessReclaim,
  parseReclaimRequest,
  type ReclaimAssessment,
  type ReclaimReason,
} from '../moderation/reclaim'
import { parseSanctionsEntry } from '../moderation/sanctions'
import { notifyHandleReclaimed, notifyImpersonationReview } from '../notification/notify'
import { normalizeHandle } from '../validation/handle'
import { apiError, invalidBody, json, noContent, notFound, readJsonBody } from './http'

type ModerationIdentity =
  { ok: true; profile: Profile; wallet: string } | { ok: false; response: Response }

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
    evidence: parsed.value.evidence,
  })

  if (!result.ok) {
    return apiError(409, 'ALREADY_EXISTS', 'You already have an open report about this profile.')
  }

  // Reports are between the reporter and the admins, and the reporter is the
  // caller. The response deliberately omits every reporter field: there is no
  // shape here in which an identity could be handed to the reported profile,
  // and the form only needs the id.
  return json(
    {
      id: result.report.id,
      subjectHandle: result.report.subjectHandle,
      reason: result.report.reason,
      note: result.report.note,
      evidence: result.report.evidence,
      status: result.report.status,
      createdAt: result.report.createdAt,
    },
    201,
  )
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
 *
 * An IMPERSONATION report takes an `outcome` instead of a bare resolve/dismiss
 * (F-130), and `RENAME` is the one outcome that writes to a profile: the
 * impostor's handle is reclaimed before the report is closed. The rename is
 * guarded and can only happen once; if the report closes first in a race, the
 * rename already made is reported as the conflict it is rather than undone.
 */
export async function handleDecideReport(
  db: D1Database,
  id: string,
  request: Request,
  actor: string | null,
): Promise<Response> {
  const existing = await findReportById(db, id)
  if (!existing) return notFound('report')

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseReportDecision(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  if (existing.status !== 'OPEN') {
    return apiError(409, 'ALREADY_DECIDED', 'That report was already decided.')
  }

  const isImpersonation = existing.reason === 'IMPERSONATION'
  const { resolution, outcome } = parsed.value

  // The reason decides whether an outcome is required or forbidden; the
  // parser only knows it is one of the four.
  if (isImpersonation && outcome === null) {
    return invalidBody([{ field: 'outcome', reason: 'REQUIRED' }])
  }
  if (!isImpersonation && outcome !== null) {
    return invalidBody([{ field: 'outcome', reason: 'NOT_ALLOWED' }])
  }
  // The two fields must agree: only DISMISS is a dismissal.
  if (isImpersonation && (parsed.value.decision === 'DISMISS') !== (outcome === 'DISMISS')) {
    return invalidBody([{ field: 'outcome', reason: 'NOT_ALLOWED' }])
  }

  let renamed: { profile: Profile; previousHandle: string } | null = null

  if (isImpersonation && outcome === 'RENAME') {
    const candidate = await findReclaimCandidate(db, existing.subjectHandle)
    if (!candidate) return notFound('profile')

    const assessment = assessReclaim(reclaimSubject(candidate), 'IMPERSONATION')
    if (!assessment.eligible) return apiError(409, 'FORBIDDEN', assessment.message)

    const moved = await reclaimHandle(db, {
      profile: candidate.profile,
      reason: 'IMPERSONATION',
      reportId: existing.id,
      note: resolution,
      actor,
    })

    if (!moved.ok) {
      return moved.reason === 'NO_ALIAS'
        ? apiError(409, 'HANDLE_TAKEN', 'Could not find a free alias to rename to. Try again.')
        : apiError(409, 'ALREADY_DECIDED', 'That profile changed while you were deciding. Reload.')
    }

    renamed = { profile: moved.profile, previousHandle: moved.reclaim.handle }
  }

  // For an impersonation report the outcome is the decision; `decision` is
  // still parsed (and required) so one body shape serves both kinds, but the
  // outcome is what the status follows from.
  const status = isImpersonation
    ? IMPERSONATION_OUTCOME_STATUS[outcome!]
    : parsed.value.decision === 'RESOLVE'
      ? 'RESOLVED'
      : 'DISMISSED'

  const result = await decideReport(db, id, { status, resolution, outcome, actor })

  if (!result.ok) {
    return result.reason === 'NOT_FOUND'
      ? notFound('report')
      : apiError(409, 'ALREADY_DECIDED', 'That report was already decided.')
  }

  if (renamed) await notifyHandleReclaimed(db, renamed)
  if (isImpersonation && outcome === 'REQUEST_CHANGE') {
    await notifyImpersonationReview(db, {
      profileId: existing.subjectProfileId,
      outcome,
      handle: existing.subjectHandle,
    })
  }
  if (isImpersonation && outcome === 'VERIFY_REAL' && existing.reporterProfileId) {
    await notifyImpersonationReview(db, {
      profileId: existing.reporterProfileId,
      outcome,
      handle: existing.subjectHandle,
    })
  }

  return json(result.report)
}

/** Appends one evidence link to an OPEN report. Reporter identity is untouched. */
export async function handleAddReportEvidence(
  db: D1Database,
  id: string,
  request: Request,
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseReportEvidence(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const report = await findReportById(db, id)
  if (!report) return notFound('report')
  if (report.status !== 'OPEN') {
    return apiError(409, 'ALREADY_DECIDED', 'That report was already decided.')
  }

  // De-duplicated and re-capped: the list is a review aid, not storage.
  const evidence = [...new Set([...report.evidence, parsed.value.url])].slice(0, MAX_EVIDENCE_LINKS)
  const updated = await updateReportEvidence(db, id, evidence)

  return updated
    ? json(updated)
    : apiError(409, 'ALREADY_DECIDED', 'That report was already decided.')
}

/* ── Handle reclaim ────────────────────────────────────────────────────── */

/** The pure view of a candidate, so eligibility is computed in one place. */
function reclaimSubject(candidate: ReclaimCandidate) {
  return {
    kind: candidate.profile.kind,
    verified: candidate.verified,
    minted: candidate.profile.mint !== null,
    updatedAt: candidate.profile.updatedAt,
    questCount: candidate.questCount,
    openImpersonationReports: candidate.openImpersonationReports,
    reclaimsInCooldown: candidate.reclaimsInCooldown,
  }
}

function assessAll(candidate: ReclaimCandidate): (ReclaimAssessment & { reason: ReclaimReason })[] {
  return RECLAIM_REASONS.map((reason) => ({
    reason,
    ...assessReclaim(reclaimSubject(candidate), reason),
  }))
}

/** `GET /api/admin/reclaim?handle=` -- the preview the UI renders before acting. */
export async function handleReclaimPreview(db: D1Database, url: URL): Promise<Response> {
  const raw = url.searchParams.get('handle')
  if (!raw) return invalidBody([{ field: 'handle', reason: 'REQUIRED' }])

  const candidate = await findReclaimCandidate(db, normalizeHandle(raw))
  if (!candidate) return notFound('profile')

  const { profile } = candidate
  return json({
    profile: {
      id: profile.id,
      handle: profile.handle,
      displayName: profile.displayName,
      kind: profile.kind,
      ownerId: profile.ownerId,
      verified: candidate.verified,
      minted: profile.mint !== null,
      quests: candidate.questCount,
      updatedAt: profile.updatedAt,
    },
    assessments: assessAll(candidate),
  })
}

/**
 * `POST /api/admin/reclaim` -- rename the incumbent and free the handle.
 *
 * Eligibility is recomputed here from fresh rows; the preview is a convenience
 * and never the authority. Every successful call writes one `handle_reclaim`
 * row, and the middleware writes the `admin_audit` row for the request.
 */
export async function handleReclaim(
  db: D1Database,
  request: Request,
  actor: string | null,
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseReclaimRequest(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const candidate = await findReclaimCandidate(db, normalizeHandle(parsed.value.handle))
  if (!candidate) return notFound('profile')

  const assessment = assessReclaim(reclaimSubject(candidate), parsed.value.reason)
  if (!assessment.eligible) return apiError(409, 'FORBIDDEN', assessment.message)

  const result = await reclaimHandle(db, {
    profile: candidate.profile,
    reason: parsed.value.reason,
    reportId: null,
    note: parsed.value.note,
    actor,
  })

  if (!result.ok) {
    return result.reason === 'NO_ALIAS'
      ? apiError(409, 'HANDLE_TAKEN', 'Could not find a free alias to rename to. Try again.')
      : apiError(409, 'ALREADY_DECIDED', 'That profile changed while you were deciding. Reload.')
  }

  await notifyHandleReclaimed(db, {
    profile: result.profile,
    previousHandle: result.reclaim.handle,
  })

  return json({ reclaim: result.reclaim, profile: result.profile })
}

/* ── Sanctions list ────────────────────────────────────────────────────── */

export async function handleListSanctions(db: D1Database): Promise<Response> {
  return json({ entries: await listSanctionsEntries(db) })
}

export async function handleAddSanctions(
  db: D1Database,
  request: Request,
  actor: string | null,
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseSanctionsEntry(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const entry = await upsertSanctionsEntry(db, { ...parsed.value, addedBy: actor })
  return json(entry, 201)
}

export async function handleRemoveSanctions(db: D1Database, address: string): Promise<Response> {
  // Astro already decoded the path parameter; decoding again would throw on a
  // literal `%` in a hand-typed URL.
  return (await deleteSanctionsEntry(db, address)) ? noContent() : notFound('sanctions entry')
}

/* ── Retention ─────────────────────────────────────────────────────────── */

/** `POST /api/admin/retention` -- run the documented sweep once, by hand. */
export async function handleRunRetention(db: D1Database): Promise<Response> {
  return json({ swept: await runRetentionSweep(db) })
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
