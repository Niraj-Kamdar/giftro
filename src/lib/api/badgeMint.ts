/**
 * The on-chain half of a badge (F-059), its sponsored shape (F-071) and the
 * dispute flag that is the only honest remedy once it exists (F-132).
 *
 * The ordering is the same security property as profile minting: the org's own
 * wallet signs and pays, and then the server *checks the chain* before writing
 * anything down. Nothing in the POST body is trusted except the asset id, and
 * that is used only as the thing to go and look up.
 *
 * Three differences from a profile mint, each load-bearing:
 *
 * - **The owner is the recipient, not the caller.** A profile mint is the
 *   owner minting for themselves; a badge mint is the org minting for somebody
 *   else. `verifyMintedAsset` is therefore given the recipient wallet from the
 *   badge row, never the org's, and the recipient never has to sign or hold SOL.
 * - **The metadata path is checked.** The org controls both the badge row and
 *   the transaction, so ownership alone would let it point badge A at badge
 *   B's asset. The URI is immutable after creation and keyed by badge id.
 * - **A dispute cannot delete the asset.** Permanent freeze, authority None:
 *   the token outlives any off-chain decision, so the flag is a statement
 *   about the claim rather than a revocation of it.
 */

import { resolveAuthenticatedWallet } from '../auth/ownership'
import type { SessionConfig } from '../auth/session'
import { findProfileById } from '../db/profile'
import {
  decideBadgeDispute,
  findBadgeById,
  findBadgeTemplateById,
  listBadgeDisputes,
  openBadgeDispute,
  recordBadgeMint,
  type BadgeDisputeStatus,
} from '../db/badge'
import { verifyMintedAsset } from '../mint/das'
import {
  badgeMetadataPath,
  publicMintConfig,
  type MintServerConfig,
} from '../mint/config'
import { badgeAssetName, parseBadgeMintClaim } from '../mint/badge'
import { recordMintEventSafely } from '../mint/events'
import { apiError, invalidBody, json, notFound, readJsonBody } from './http'
import { requireOrgAccess } from './badge'

const MINT_OFF = 'Minting is not configured on this deployment.'

const MAX_APPEAL_REASON = 1000

/* ── Minting ───────────────────────────────────────────────────────────── */

/**
 * What the browser needs to build the transaction: the public half of the mint
 * config, the permanent metadata path, and the wallet that will own it.
 *
 * A separate GET rather than reusing `/api/mint/quote`: a badge mint has no
 * donation and no price, so pricing it would make a price-feed outage block a
 * free mint.
 */
export async function handleGetBadgeMintTarget(
  db: D1Database,
  handle: string,
  id: string,
  request: Request,
  sessionConfig: SessionConfig,
  mintConfig: MintServerConfig | null,
): Promise<Response> {
  if (!mintConfig) return apiError(503, 'MINT_UNAVAILABLE', MINT_OFF)

  const access = await requireOrgAccess(db, handle, request, sessionConfig, 'ISSUE')
  if (!access.ok) return access.response

  const resolved = await mintTarget(db, access.profile.id, id)
  if (!resolved.ok) return resolved.response

  // F-097: the first funnel stage. Keyed by the org profile and the hour (a
  // badge has no asset yet), so a console that re-opens the target is one
  // quote, not demand.
  await recordMintEventSafely(db, { stage: 'QUOTE', profileId: access.profile.id })

  return json({
    config: publicMintConfig(mintConfig),
    metadataPath: badgeMetadataPath(resolved.badge.id),
    assetName: badgeAssetName(resolved.templateName),
    recipientWallet: resolved.badge.recipientWallet,
  })
}

type MintTarget =
  | { ok: true; badge: NonNullable<Awaited<ReturnType<typeof findBadgeById>>>; templateName: string }
  | { ok: false; response: Response }

/** Shared by GET and POST: the same refusals, so they cannot drift. */
async function mintTarget(db: D1Database, orgProfileId: string, id: string): Promise<MintTarget> {
  const badge = await findBadgeById(db, id)
  // Another org's badge is indistinguishable from a missing one: this org may
  // not learn that it exists.
  if (!badge || badge.issuerProfileId !== orgProfileId) return { ok: false, response: notFound('badge') }

  if (badge.mintAddress) {
    return {
      ok: false,
      response: apiError(409, 'ALREADY_EXISTS', 'That badge is already on-chain.'),
    }
  }
  if (badge.status === 'REVOKED') {
    return {
      ok: false,
      response: apiError(409, 'NOT_CLAIMABLE', 'A revoked badge cannot be minted.'),
    }
  }
  if (!badge.recipientWallet) {
    return {
      ok: false,
      response: apiError(
        422,
        'VALIDATION_FAILED',
        'That badge has no recipient wallet to own the asset. Issue it to a wallet or handle first.',
      ),
    }
  }

  const template = await findBadgeTemplateById(db, badge.templateId)
  return { ok: true, badge, templateName: template?.name ?? 'Giftro badge' }
}

/**
 * Records a badge mint after proving it. The body names the asset and
 * signature; the chain decides whether either is true.
 */
export async function handlePostBadgeMint(
  db: D1Database,
  handle: string,
  id: string,
  request: Request,
  sessionConfig: SessionConfig,
  mintConfig: MintServerConfig | null,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  if (!mintConfig) return apiError(503, 'MINT_UNAVAILABLE', MINT_OFF)

  const access = await requireOrgAccess(db, handle, request, sessionConfig, 'ISSUE')
  if (!access.ok) return access.response

  // Already minted -- a retry of a POST that landed, or a second tab. Report
  // the mint rather than an error: from the org's side nothing went wrong.
  const existing = await findBadgeById(db, id)
  if (existing && existing.issuerProfileId === access.profile.id && existing.mintAddress) {
    return json(existing, 200)
  }

  const resolved = await mintTarget(db, access.profile.id, id)
  if (!resolved.ok) return resolved.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const claim = parseBadgeMintClaim(body.body)
  if (!claim.ok) return apiError(422, 'VALIDATION_FAILED', claim.message)

  // F-097: the wallet signed and sent. Same stages as a profile mint, and the
  // asset is the dedupe key, so a retried POST is one signed event.
  await recordMintEventSafely(db, {
    stage: 'SIGNED',
    profileId: access.profile.id,
    asset: claim.value.asset,
  })

  const verification = await verifyMintedAsset(
    {
      rpcUrl: mintConfig.rpcUrl,
      assetId: claim.value.asset,
      // From the badge row, never the body: the org is the minter, the
      // recipient is the owner, and only the row knows who that is.
      expectedOwner: resolved.badge.recipientWallet!,
      expectedCollection: mintConfig.collection,
      expectedMetadataPath: badgeMetadataPath(resolved.badge.id),
    },
    fetchImpl,
  )

  if (!verification.ok) {
    await recordMintEventSafely(db, {
      stage: 'FAILURE',
      profileId: access.profile.id,
      asset: claim.value.asset,
      reason: verification.reason,
    })
    return verificationError(verification.reason)
  }

  await recordMintEventSafely(db, {
    stage: 'VERIFIED',
    profileId: access.profile.id,
    asset: claim.value.asset,
  })

  const recorded = await recordBadgeMint(db, resolved.badge.id, {
    asset: claim.value.asset,
    signature: claim.value.signature,
  })

  if (!recorded.ok) {
    if (recorded.reason === 'ASSET_TAKEN') {
      await recordMintEventSafely(db, {
        stage: 'FAILURE',
        profileId: access.profile.id,
        asset: claim.value.asset,
        reason: 'ASSET_TAKEN',
      })
      return apiError(409, 'ASSET_TAKEN', 'That asset is already recorded against another badge.')
    }
    // Lost the race to a concurrent confirmation of the same mint. It is
    // recorded, so re-read and answer with a success.
    const current = await findBadgeById(db, resolved.badge.id)
    return current ? json(current) : notFound('badge')
  }

  await recordMintEventSafely(db, {
    stage: 'SUCCESS',
    profileId: access.profile.id,
    asset: claim.value.asset,
  })

  return json(recorded.badge, 201)
}

/** `NOT_FOUND` is 409: the indexer may simply not have caught up yet. */
function verificationError(reason: string): Response {
  const messages: Record<string, [number, string]> = {
    NOT_FOUND: [409, 'That asset is not indexed yet. Give it a moment and try again.'],
    WRONG_OWNER: [422, 'That asset is not owned by the badge recipient.'],
    WRONG_COLLECTION: [422, 'That asset was not minted by Giftro.'],
    WRONG_METADATA: [422, 'That asset does not belong to this badge.'],
    NOT_SOULBOUND: [422, 'That asset is transferable, so it is not a genuine Giftro badge.'],
    BURNED: [422, 'That asset has been burned.'],
    RPC_UNAVAILABLE: [503, 'Could not reach Solana to check the mint. Try again in a moment.'],
  }
  const [status, message] = messages[reason] ?? [502, 'Could not verify the mint.']
  return apiError(
    status,
    reason === 'RPC_UNAVAILABLE' ? 'MINT_UNAVAILABLE' : 'MINT_UNVERIFIED',
    message,
  )
}

/* ── Appeals (F-132) ───────────────────────────────────────────────────── */

/**
 * The recipient's appeal. Deliberately not the issuer's: an org disputing its
 * own claim is nonsense, and the admin mark exists for anything an admin spots.
 *
 * Allowed to the badge's recipient wallet, or to the owner of the recipient
 * profile -- the same two ways a badge can be addressed in the first place.
 */
export async function handleOpenBadgeDispute(
  db: D1Database,
  id: string,
  request: Request,
  sessionConfig: SessionConfig,
): Promise<Response> {
  const auth = await resolveAuthenticatedWallet(request, sessionConfig)
  if (!auth.ok) return auth.response

  const badge = await findBadgeById(db, id)
  if (!badge) return notFound('badge')

  if (!(await isRecipientSide(db, badge, auth.wallet.walletAddress))) {
    return apiError(403, 'FORBIDDEN', 'Only the badge recipient can appeal it.')
  }
  if (badge.status === 'REVOKED') {
    return apiError(409, 'NOT_CLAIMABLE', 'A revoked badge has nothing left to appeal.')
  }

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const reason = parseReason(body.body)
  if (!reason.ok) return invalidBody(reason.errors)

  const opened = await openBadgeDispute(db, id, reason.value)
  if (!opened.ok) {
    return opened.reason === 'NOT_FOUND'
      ? notFound('badge')
      : apiError(409, 'ALREADY_EXISTS', 'That badge already has an open appeal.')
  }

  return json(opened.badge, 201)
}

async function isRecipientSide(
  db: D1Database,
  badge: { recipientWallet: string | null; recipientProfileId: string | null },
  wallet: string,
): Promise<boolean> {
  if (badge.recipientWallet === wallet) return true
  if (!badge.recipientProfileId) return false
  const profile = await findProfileById(db, badge.recipientProfileId)
  return profile?.ownerId === wallet
}

function parseReason(body: unknown): { ok: true; value: string } | { ok: false; errors: { field: string; reason: string }[] } {
  const raw = (body as { reason?: unknown })?.reason
  if (typeof raw !== 'string') return { ok: false, errors: [{ field: 'reason', reason: 'REQUIRED' }] }
  const reason = raw.trim()
  if (reason.length === 0) return { ok: false, errors: [{ field: 'reason', reason: 'EMPTY' }] }
  if (reason.length > MAX_APPEAL_REASON) {
    return { ok: false, errors: [{ field: 'reason', reason: 'TOO_LONG' }] }
  }
  return { ok: true, value: reason }
}

/* ── Admin ─────────────────────────────────────────────────────────────── */

const DISPUTE_STATUSES: readonly BadgeDisputeStatus[] = ['NONE', 'OPEN', 'CLEARED']

/** Reached only through the Access-gated /api/admin prefix. */
export async function handleListBadgeDisputes(db: D1Database, url: URL): Promise<Response> {
  const raw = url.searchParams.get('status')
  if (raw !== null && raw !== 'ALL' && !DISPUTE_STATUSES.includes(raw as BadgeDisputeStatus)) {
    return invalidBody([{ field: 'status', reason: 'NOT_ALLOWED' }])
  }

  const status =
    raw === null || raw === 'ALL' ? undefined : (raw as BadgeDisputeStatus)
  return json({ disputes: await listBadgeDisputes(db, status) })
}

/**
 * Marks a badge disputed or clears it. The actor is the verified Access
 * identity from the middleware, never the request body.
 */
export async function handleAdminDecideBadgeDispute(
  db: D1Database,
  id: string,
  request: Request,
  actor: string | null,
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const raw = body.body as { decision?: unknown; reason?: unknown; resolution?: unknown }
  if (raw?.decision !== 'MARK_DISPUTED' && raw?.decision !== 'CLEAR') {
    return invalidBody([{ field: 'decision', reason: 'NOT_ALLOWED' }])
  }
  if (raw.reason !== undefined && raw.reason !== null && typeof raw.reason !== 'string') {
    return invalidBody([{ field: 'reason', reason: 'EXPECTED_STRING' }])
  }
  if (raw.resolution !== undefined && raw.resolution !== null && typeof raw.resolution !== 'string') {
    return invalidBody([{ field: 'resolution', reason: 'EXPECTED_STRING' }])
  }

  const decided = await decideBadgeDispute(db, id, {
    status: raw.decision === 'MARK_DISPUTED' ? 'OPEN' : 'CLEARED',
    reason: typeof raw.reason === 'string' ? raw.reason.trim() || null : null,
    resolution: typeof raw.resolution === 'string' ? raw.resolution.trim() || null : null,
    actor,
  })

  if (!decided.ok) {
    const messages: Record<string, string> = {
      NOT_FOUND: 'No such badge.',
      ALREADY_OPEN: 'That badge is already marked disputed.',
      NOT_OPEN: 'That badge is not disputed, so there is nothing to clear.',
    }
    const status = decided.reason === 'NOT_FOUND' ? 404 : 409
    return apiError(status, decided.reason === 'NOT_FOUND' ? 'NOT_FOUND' : 'ALREADY_DECIDED', messages[decided.reason])
  }

  return json(decided.badge)
}
