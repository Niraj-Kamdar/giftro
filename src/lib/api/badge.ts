/**
 * Badge endpoints.
 *
 * Every write here is gated in the HANDLER, not only in the console that calls
 * it: `requireOrgAccess` is the single gate, and it answers three questions in
 * order --
 *
 *   1. Is there a wallet identity at all? (401 if not.)
 *   2. Does that wallet own the org profile? (`requireProfileOwner`, which also
 *      claims an ownerless profile for the first caller, exactly like /edit.)
 *   3. If not, is it an invited member with the role this action needs?
 *
 * The UI mirrors the same answers so a viewer is never shown a button that
 * would 403, but the mirror grants nothing.
 */

import { requireProfileOwner, resolveAuthenticatedWallet } from '../auth/ownership'
import { requireApiKey, type ApiKeyAuthOptions } from '../auth/apiKey'
import type { SessionConfig } from '../auth/session'
import { findProfileByHandle, findProfileById, findProfileByOwnerId } from '../db/profile'
import type { Profile } from '../db/profile'
import {
  claimBadge,
  deleteOrgMember,
  findBadgeByClaimCode,
  findBadgeById,
  findBadgeTemplateById,
  findOrgMember,
  findPublicBadgeById,
  generateClaimCode,
  insertBadgeTemplate,
  insertOrgMember,
  isProfileVerified,
  issueBadge,
  listBadgeAudit,
  listBadgeTemplates,
  listBadgesByIssuer,
  listOrgMembers,
  listOrgsForAdmin,
  listPendingBadgesForWallet,
  revokeBadge,
  setOrgVerified,
  writeBadgeAudit,
  type Badge,
  type OrgMember,
} from '../db/badge'
import type { BadgeRecipient, OrgRole } from '../validation/badge'
import {
  parseBadgeBatchRequest,
  parseBadgeIssue,
  parseBadgeTemplateCreate,
  parseClaimCode,
  parseOrgMemberInvite,
} from '../validation/badge'
import { normalizeHandle } from '../validation/handle'
import { readOrgAnalytics } from '../db/org'
import type { Cluster } from '../mint/config'
import { requireIssuanceEntitlement, requireSeatEntitlement } from '../subscription/entitlement'
import { notifyBadgeClaimed, notifyBadgeIssued } from '../notification/notify'
import { drainWebhookOutbox, type WebhookDeliveryOptions } from '../webhook/deliver'
import { enqueueBadgeIssued } from '../webhook/store'
import {
  apiError,
  invalidBody,
  json,
  noContent,
  notFound,
  readJsonBody,
  runWrite,
  type ApiErrorCode,
} from './http'

/* ── The org gate ──────────────────────────────────────────────────────── */

export type OrgCapability = 'READ' | 'ISSUE' | 'ADMIN'

export type OrgAccess =
  | { ok: true; profile: Profile; wallet: string; role: OrgRole }
  | { ok: false; response: Response }

export async function requireOrgAccessForProfile(
  db: D1Database,
  profile: Profile,
  request: Request,
  config: SessionConfig,
  capability: OrgCapability,
): Promise<OrgAccess> {
  const owned = await requireProfileOwner(db, profile, request, config)
  if (owned.ok) {
    return { ok: true, profile: owned.profile, wallet: owned.wallet.walletAddress, role: 'OWNER' }
  }
  // No identity: a member cannot be found without one.
  if (owned.response.status === 401) return owned

  // Not the owner. Re-prove the wallet so membership can be looked up; the
  // duplicate HMAC is cheap and keeps this reusing requireProfileOwner rather
  // than growing a second copy of the claim logic.
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth

  const member = await findOrgMember(db, profile.id, auth.wallet.walletAddress)
  if (!member) return owned

  if (capability === 'ADMIN' && member.role !== 'OWNER') {
    return { ok: false, response: apiError(403, 'FORBIDDEN', 'Only the org owner can do that.') }
  }
  if (capability === 'ISSUE' && member.role === 'VIEWER') {
    return { ok: false, response: apiError(403, 'FORBIDDEN', 'Viewers cannot issue badges.') }
  }

  return { ok: true, profile, wallet: auth.wallet.walletAddress, role: member.role }
}

export async function requireOrgAccess(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
  capability: OrgCapability,
): Promise<OrgAccess> {
  const profile = await findProfileByHandle(db, normalizeHandle(handle))
  if (!profile) return { ok: false, response: notFound('profile') }
  return requireOrgAccessForProfile(db, profile, request, config, capability)
}

/* ── Issuance helpers ──────────────────────────────────────────────────── */

type IssueOutcome =
  | { ok: true; badge: Badge }
  | {
      ok: false
      status: number
      code: ApiErrorCode
      message: string
      fields?: { field: string; reason: string }[]
    }

type ResolvedRecipient =
  | {
      ok: true
      recipientProfileId: string | null
      recipientWallet: string | null
      status: 'PENDING' | 'CLAIMED'
    }
  | { ok: false; status: number; code: ApiErrorCode; message: string; fields?: { field: string; reason: string }[] }

/**
 * A handle must exist and becomes the profile recipient; a wallet is attached
 * to the profile that already owns it, or waits as PENDING for a future claim.
 */
async function resolveRecipient(
  db: D1Database,
  recipient: BadgeRecipient,
  issuerProfileId: string,
): Promise<ResolvedRecipient> {
  if (recipient.kind === 'HANDLE') {
    const profile = await findProfileByHandle(db, recipient.handle)
    if (!profile) {
      return {
        ok: false,
        status: 422,
        code: 'VALIDATION_FAILED',
        message: 'No profile holds that handle.',
        fields: [{ field: 'recipient', reason: 'NOT_FOUND' }],
      }
    }
    if (profile.id === issuerProfileId) {
      return {
        ok: false,
        status: 422,
        code: 'VALIDATION_FAILED',
        message: 'An org cannot issue a badge to itself.',
        fields: [{ field: 'recipient', reason: 'SELF' }],
      }
    }
    return {
      ok: true,
      recipientProfileId: profile.id,
      recipientWallet: profile.ownerId,
      status: 'CLAIMED',
    }
  }

  const profile = await findProfileByOwnerId(db, recipient.wallet)
  if (profile) {
    if (profile.id === issuerProfileId) {
      return {
        ok: false,
        status: 422,
        code: 'VALIDATION_FAILED',
        message: 'An org cannot issue a badge to itself.',
        fields: [{ field: 'recipient', reason: 'SELF' }],
      }
    }
    return {
      ok: true,
      recipientProfileId: profile.id,
      recipientWallet: recipient.wallet,
      status: 'CLAIMED',
    }
  }

  return { ok: true, recipientProfileId: null, recipientWallet: recipient.wallet, status: 'PENDING' }
}

/** Random code, checked against the unique index before it is handed out. */
async function uniqueClaimCode(db: D1Database): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generateClaimCode()
    if (!(await findBadgeByClaimCode(db, code))) return code
  }
  throw new Error('could not generate a unique claim code')
}

/**
 * The one issuance path. The console, the batch and the org API all call this;
 * none of them re-implements template ownership, recipient resolution, the
 * claim code or the webhook enqueue.
 *
 * `actorWallet` is the wallet behind the request when there is one, and null
 * for a machine credential (an API key) with no wallet attached.
 */
export async function issueBadgeForOrg(
  db: D1Database,
  issuer: Profile,
  templateId: string,
  recipient: BadgeRecipient,
  note: string | null,
  actorWallet: string | null,
): Promise<IssueOutcome> {
  const template = await findBadgeTemplateById(db, templateId)
  if (!template || template.issuerProfileId !== issuer.id) {
    return { ok: false, status: 404, code: 'NOT_FOUND', message: 'No such badge template.' }
  }

  // F-108: the plan gate sits on the one issuance path, so the console, the
  // batch and the API cannot disagree about it -- and it is a server check,
  // not a hidden button. It runs after template ownership so a stranger still
  // gets a 404 rather than news about somebody else's plan.
  const entitlement = await requireIssuanceEntitlement(db, issuer.id)
  if (!entitlement.ok) {
    return {
      ok: false,
      status: 402,
      code: 'PAYMENT_REQUIRED',
      message: entitlement.message,
    }
  }

  const resolved = await resolveRecipient(db, recipient, issuer.id)
  if (!resolved.ok) return resolved

  const claimCode = resolved.status === 'PENDING' ? await uniqueClaimCode(db) : null

  const written = await runWrite(() =>
    issueBadge(db, {
      templateId,
      issuerProfileId: issuer.id,
      recipientProfileId: resolved.recipientProfileId,
      recipientWallet: resolved.recipientWallet,
      status: resolved.status,
      claimCode,
      note,
    }),
  )
  if (!written.ok) return { ok: false, status: 500, code: 'INTERNAL', message: 'Could not issue the badge.' }
  if (!written.value.ok) {
    return {
      ok: false,
      status: 409,
      code: 'ALREADY_ISSUED',
      message: 'That template was already issued to this recipient.',
    }
  }

  const badge = written.value.badge
  await writeBadgeAudit(db, {
    issuerProfileId: issuer.id,
    badgeId: badge.id,
    templateId,
    actorWallet,
    action: 'BADGE_ISSUED',
    detail: JSON.stringify({
      recipientProfileId: badge.recipientProfileId,
      recipientWallet: badge.recipientWallet,
    }),
  })

  // After the write, never instead of it: a notification is a record of the
  // issuance, and a failure to record it must not undo one.
  await notifyBadgeIssued(db, { issuer, templateName: template.name, badge })

  // Same rule for the webhook outbox. The payload is projected in the store,
  // never the Badge object, which carries the recipient's claim code.
  try {
    await enqueueBadgeIssued(db, {
      issuer,
      badge,
      template: { id: template.id, kind: template.kind, name: template.name },
    })
  } catch {
    console.warn('[webhook] could not enqueue badge.issued')
  }

  return { ok: true, badge }
}

function outcomeError(outcome: Extract<IssueOutcome, { ok: false }>): Response {
  return apiError(outcome.status, outcome.code, outcome.message, outcome.fields)
}

/* ── Access ────────────────────────────────────────────────────────────── */

export async function handleGetOrgAccess(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
  cluster: Cluster | null = null,
): Promise<Response> {
  const access = await requireOrgAccess(db, handle, request, config, 'READ')
  if (!access.ok) return access.response

  return json({
    handle: access.profile.handle,
    displayName: access.profile.displayName,
    role: access.role,
    verified: await isProfileVerified(db, access.profile.id),
    // F-095: the console shows which cluster its mint buttons act on, and a
    // devnet warning before anything is signed. Null when minting is off.
    cluster,
  })
}

/* ── Templates ─────────────────────────────────────────────────────────── */

export async function handleListBadgeTemplates(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const access = await requireOrgAccess(db, handle, request, config, 'READ')
  if (!access.ok) return access.response

  return json({ templates: await listBadgeTemplates(db, access.profile.id) })
}

export async function handleCreateBadgeTemplate(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const access = await requireOrgAccess(db, handle, request, config, 'ISSUE')
  if (!access.ok) return access.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseBadgeTemplateCreate(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const written = await runWrite(() =>
    insertBadgeTemplate(db, access.profile.id, parsed.value),
  )
  if (!written.ok) return written.response
  if (!written.value.ok) {
    return apiError(409, 'ALREADY_EXISTS', 'That org already has a template with that name.')
  }

  const template = written.value.template
  await writeBadgeAudit(db, {
    issuerProfileId: access.profile.id,
    templateId: template.id,
    actorWallet: access.wallet,
    action: 'TEMPLATE_CREATED',
    detail: JSON.stringify({ name: template.name, kind: template.kind }),
  })

  return json(template, 201, { location: `/api/org/${access.profile.handle}/badges/templates` })
}

/* ── Issuance ──────────────────────────────────────────────────────────── */

export async function handleListIssuedBadges(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const access = await requireOrgAccess(db, handle, request, config, 'READ')
  if (!access.ok) return access.response

  return json({ badges: await listBadgesByIssuer(db, access.profile.id) })
}

export async function handleIssueBadge(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
  delivery?: WebhookDeliveryOptions,
): Promise<Response> {
  const access = await requireOrgAccess(db, handle, request, config, 'ISSUE')
  if (!access.ok) return access.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseBadgeIssue(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const outcome = await issueBadgeForOrg(
    db,
    access.profile,
    parsed.value.templateId,
    parsed.value.recipient,
    parsed.value.note,
    access.wallet,
  )
  if (!outcome.ok) return outcomeError(outcome)

  await drainWebhookOutbox(db, delivery)
  return json(outcome.badge, 201, { location: `/api/badge/${outcome.badge.id}` })
}

/* ── The org API (F-067) ───────────────────────────────────────────────── */

/**
 * Which org role an API key's profile holds, in the same order the console
 * checks: the org itself (or the wallet that owns it) is OWNER, an invited
 * member gets their stored role, and everybody else gets null.
 *
 * This is the key-auth mirror of `requireOrgAccessForProfile`, not a second
 * policy: VIEWER is still refused for issuance and every write still resolves
 * through the org's own row.
 */
async function apiKeyOrgRole(
  db: D1Database,
  org: Profile,
  keyProfile: Profile,
): Promise<OrgRole | null> {
  if (keyProfile.id === org.id) return 'OWNER'
  if (keyProfile.ownerId && keyProfile.ownerId === org.ownerId) return 'OWNER'
  if (!keyProfile.ownerId) return null

  const member = await findOrgMember(db, org.id, keyProfile.ownerId)
  return member?.role ?? null
}

/**
 * `POST /api/v1/orgs/{handle}/badges` -- issue one badge with an API key.
 *
 * The same validation, the same `issueBadgeForOrg` and the same webhook event
 * as the console; what differs is only the credential. A key proves which
 * profile it belongs to, so the org check is: that profile is the org, owns
 * it, or is an invited member with an issuing role. The per-key rate limit is
 * the one every v1 call shares (F-122).
 *
 * The returned badge carries its claim code for a PENDING issuance -- the
 * issuer has to deliver it to the recipient, so it is part of the answer, but
 * it is the one field here that should not be pasted in public.
 */
export async function handleV1IssueBadge(
  db: D1Database,
  handle: string,
  request: Request,
  options: ApiKeyAuthOptions = {},
  delivery?: WebhookDeliveryOptions,
): Promise<Response> {
  const auth = await requireApiKey(db, request, 'badges:issue', options)
  if (!auth.ok) return auth.response

  const org = await findProfileByHandle(db, normalizeHandle(handle))
  if (!org || org.kind !== 'ORG') return notFound('org')

  const role = await apiKeyOrgRole(db, org, auth.auth.profile)
  if (!role) {
    return apiError(403, 'FORBIDDEN', 'That API key does not belong to this org.')
  }
  if (role === 'VIEWER') {
    return apiError(403, 'FORBIDDEN', 'Viewers cannot issue badges.')
  }

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseBadgeIssue(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const outcome = await issueBadgeForOrg(
    db,
    org,
    parsed.value.templateId,
    parsed.value.recipient,
    parsed.value.note,
    auth.auth.profile.ownerId,
  )
  if (!outcome.ok) return outcomeError(outcome)

  // After the write, like the console: a slow subscriber never delays the
  // issuance, and a delivery failure never undoes one.
  await drainWebhookOutbox(db, delivery)

  const response = json(outcome.badge, 201, { location: `/api/badge/${outcome.badge.id}` })
  // The same books as the read handlers in apiKeyV1: this request spent one
  // unit of the key's window, so the answer says what is left.
  response.headers.set('x-ratelimit-limit', String(auth.auth.limit))
  response.headers.set('x-ratelimit-remaining', String(auth.auth.remaining))
  return response
}

export type BatchFailure = { line: number | null; code: string; message: string }

/**
 * Pasted CSV. Rows are issued one at a time rather than as one transaction:
 * a duplicate on line 12 must not throw away the eleven people before it.
 * The unique indexes still make each row atomic.
 */
export async function handleBatchIssueBadges(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
  delivery?: WebhookDeliveryOptions,
): Promise<Response> {
  const access = await requireOrgAccess(db, handle, request, config, 'ISSUE')
  if (!access.ok) return access.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseBadgeBatchRequest(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const issued: Badge[] = []
  const failed: BatchFailure[] = parsed.value.errors.map((error) => ({
    line: /^csv\[(\d+)\]/.exec(error.field)?.[1]
      ? Number(/^csv\[(\d+)\]/.exec(error.field)![1])
      : null,
    code: error.reason,
    message: `${error.field}: ${error.reason}`,
  }))

  for (const row of parsed.value.rows) {
    const outcome = await issueBadgeForOrg(
      db,
      access.profile,
      parsed.value.templateId,
      row.recipient,
      row.note,
      access.wallet,
    )
    if (outcome.ok) issued.push(outcome.badge)
    else failed.push({ line: row.line, code: outcome.code, message: outcome.message })
  }

  if (issued.length > 0) {
    await writeBadgeAudit(db, {
      issuerProfileId: access.profile.id,
      templateId: parsed.value.templateId,
      actorWallet: access.wallet,
      action: 'BADGE_BATCH_ISSUED',
      detail: JSON.stringify({ issued: issued.length, failed: failed.length }),
    })
    await drainWebhookOutbox(db, delivery)
  }

  return json({ issued, failed })
}

export async function handleRevokeBadge(
  db: D1Database,
  id: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const badge = await findBadgeById(db, id)
  if (!badge) return notFound('badge')

  const issuer = await findProfileById(db, badge.issuerProfileId)
  if (!issuer) return notFound('badge')

  const access = await requireOrgAccessForProfile(db, issuer, request, config, 'ISSUE')
  if (!access.ok) return access.response

  const revoked = await revokeBadge(db, id)
  if (!revoked) return apiError(409, 'NOT_CLAIMABLE', 'That badge is already revoked.')

  await writeBadgeAudit(db, {
    issuerProfileId: issuer.id,
    badgeId: id,
    actorWallet: access.wallet,
    action: 'BADGE_REVOKED',
  })

  return noContent()
}

/* ── Public reads ──────────────────────────────────────────────────────── */

export async function handleGetBadge(db: D1Database, id: string): Promise<Response> {
  const badge = await findPublicBadgeById(db, id)
  return badge ? json(badge) : notFound('badge')
}

/* ── Claiming ──────────────────────────────────────────────────────────── */

async function claim(
  db: D1Database,
  badge: Badge,
  wallet: string,
): Promise<Response> {
  if (badge.status !== 'PENDING') {
    return apiError(409, 'NOT_CLAIMABLE', 'That badge was already claimed or revoked.')
  }
  if (badge.recipientWallet !== wallet) {
    return apiError(403, 'FORBIDDEN', 'That badge was issued to a different wallet.')
  }

  const profile = await findProfileByOwnerId(db, wallet)
  if (!profile) {
    return apiError(
      409,
      'NOT_CLAIMABLE',
      'Claim a Giftro handle first, then this badge has a sheet to land on.',
    )
  }

  const claimed = await claimBadge(db, badge.id, wallet, profile.id)
  if (!claimed.ok) {
    return claimed.reason === 'ALREADY_ISSUED'
      ? apiError(409, 'ALREADY_ISSUED', 'Your sheet already holds this badge.')
      : apiError(409, 'NOT_CLAIMABLE', 'That badge was already claimed or revoked.')
  }

  await writeBadgeAudit(db, {
    issuerProfileId: badge.issuerProfileId,
    badgeId: badge.id,
    templateId: badge.templateId,
    actorWallet: wallet,
    action: 'BADGE_CLAIMED',
  })

  await notifyBadgeClaimed(db, { badge: claimed.badge, claimer: profile })

  return json(claimed.badge)
}

export async function handleClaimBadge(
  db: D1Database,
  id: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth.response

  const badge = await findBadgeById(db, id)
  if (!badge) return notFound('badge')

  return claim(db, badge, auth.wallet.walletAddress)
}

export async function handleClaimBadgeByCode(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseClaimCode(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const badge = await findBadgeByClaimCode(db, parsed.value)
  if (!badge) return notFound('badge')

  return claim(db, badge, auth.wallet.walletAddress)
}

export async function handleListPendingBadges(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth.response

  return json({ badges: await listPendingBadgesForWallet(db, auth.wallet.walletAddress) })
}

/* ── Members (F-073) ───────────────────────────────────────────────────── */

export type OrgMemberView = OrgMember

export async function handleListOrgMembers(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const access = await requireOrgAccess(db, handle, request, config, 'READ')
  if (!access.ok) return access.response

  return json({
    ownerId: access.profile.ownerId,
    members: await listOrgMembers(db, access.profile.id),
  })
}

export async function handleInviteOrgMember(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const access = await requireOrgAccess(db, handle, request, config, 'ADMIN')
  if (!access.ok) return access.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseOrgMemberInvite(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  // F-108: seats are a plan limit, checked here where the member row would be
  // written -- the console's disabled button is a mirror, not the gate.
  const seats = await requireSeatEntitlement(db, access.profile.id)
  if (!seats.ok) {
    return apiError(402, 'PAYMENT_REQUIRED', seats.message)
  }

  const written = await runWrite(() =>
    insertOrgMember(db, access.profile.id, parsed.value.wallet, parsed.value.role, access.wallet),
  )
  if (!written.ok) return written.response

  await writeBadgeAudit(db, {
    issuerProfileId: access.profile.id,
    actorWallet: access.wallet,
    action: 'ORG_MEMBER_ADDED',
    detail: JSON.stringify({ wallet: parsed.value.wallet, role: parsed.value.role }),
  })

  return json(written.value, 201)
}

export async function handleRemoveOrgMember(
  db: D1Database,
  handle: string,
  wallet: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const access = await requireOrgAccess(db, handle, request, config, 'ADMIN')
  if (!access.ok) return access.response

  const removed = await deleteOrgMember(db, access.profile.id, wallet)
  if (!removed) return notFound('org member')

  await writeBadgeAudit(db, {
    issuerProfileId: access.profile.id,
    actorWallet: access.wallet,
    action: 'ORG_MEMBER_REMOVED',
    detail: JSON.stringify({ wallet }),
  })

  return noContent()
}

/* ── Audit log (F-066) ─────────────────────────────────────────────────── */

export async function handleListBadgeAudit(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const access = await requireOrgAccess(db, handle, request, config, 'READ')
  if (!access.ok) return access.response

  return json({ entries: await listBadgeAudit(db, access.profile.id) })
}

/* ── Org analytics (F-074) ─────────────────────────────────────────────── */

/**
 * The org's own numbers: templates, issuance by status, event check-ins and
 * the sheet's views. READ is the gate -- every member role may see them, and
 * nobody outside the org may (the same `requireOrgAccess` the console uses).
 * `no-store`: they move with every issue, claim and view.
 */
export async function handleGetOrgAnalytics(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const access = await requireOrgAccess(db, handle, request, config, 'READ')
  if (!access.ok) return access.response

  return json(await readOrgAnalytics(db, access.profile.id), 200, {
    'cache-control': 'private, no-store',
  })
}

/* ── Admin verification (F-069) ───────────────────────────────────────── */

/** Reached only through the Access-gated /api/admin prefix. */
export async function handleListOrgsForAdmin(db: D1Database): Promise<Response> {
  return json({ orgs: await listOrgsForAdmin(db) })
}

export async function handleSetOrgVerified(
  db: D1Database,
  id: string,
  request: Request,
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const record = body.body as { verified?: unknown }
  if (typeof record?.verified !== 'boolean') {
    return invalidBody([{ field: 'verified', reason: 'EXPECTED_BOOLEAN' }])
  }

  const profile = await findProfileById(db, id)
  if (!profile || profile.kind !== 'ORG') return notFound('org')

  const changed = await setOrgVerified(db, id, record.verified)
  if (!changed) return notFound('org')

  await writeBadgeAudit(db, {
    issuerProfileId: id,
    actorWallet: null,
    action: record.verified ? 'ORG_VERIFIED' : 'ORG_UNVERIFIED',
  })

  return json({ id, verified: record.verified })
}
