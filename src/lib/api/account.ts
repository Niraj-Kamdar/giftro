/**
 * F-030 and F-032: account-level reads and writes that are not about the
 * sheet's contents -- exporting everything a profile owns, and moving its
 * handle.
 *
 * Both resolve the profile from the SESSION wallet, never from the URL, so
 * there is no ownership check to forget: the wallet in the cookie is the
 * identity, and `findProfileByOwnerId` includes linked wallets (F-022).
 */

import type { SessionConfig } from '../auth/session'
import { resolveAuthenticatedWallet } from '../auth/ownership'
import { findProfileByOwnerId, isHandleTaken, type Profile } from '../db/profile'
import { renameProfile } from '../db/account'
import { listLinkedAccountsByProfileId } from '../db/aura'
import { listQuestsByProfileId } from '../db/quest'
import { listWallets } from '../db/wallet'
import { findAccountEmail } from '../onboarding/account'
import { validateHandle } from '../validation/handle'
import { isRecord } from '../validation/field'
import { apiError, invalidBody, json, notFound, readJsonBody } from './http'

type Mine =
  | { ok: true; profile: Profile }
  | { ok: false; response: Response }

async function requireProfile(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Mine> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth

  const profile = await findProfileByOwnerId(db, auth.wallet.walletAddress)
  if (!profile) {
    return {
      ok: false,
      response: apiError(404, 'NOT_FOUND', 'This wallet does not own a giftro.'),
    }
  }

  return { ok: true, profile }
}

/** A badge as its recipient sees it, without the claim code the export does not need. */
type ExportedBadge = {
  id: string
  kind: string
  name: string
  issuerHandle: string
  status: string
  issuedAt: string
  claimedAt: string | null
  revokedAt: string | null
}

async function listBadgesForExport(db: D1Database, profileId: string): Promise<ExportedBadge[]> {
  const { results } = await db
    .prepare(
      `SELECT b.id, t.kind, t.name, ip.handle AS issuer_handle,
              b.status, b.issued_at, b.claimed_at, b.revoked_at
         FROM badge b
         JOIN badge_template t ON t.id = b.template_id
         JOIN profile ip ON ip.id = b.issuer_profile_id
        WHERE b.recipient_profile_id = ?
        ORDER BY b.issued_at DESC`,
    )
    .bind(profileId)
    .all<{
      id: string
      kind: string
      name: string
      issuer_handle: string
      status: string
      issued_at: string
      claimed_at: string | null
      revoked_at: string | null
    }>()

  return results.map((row) => ({
    id: row.id,
    kind: row.kind,
    name: row.name,
    issuerHandle: row.issuer_handle,
    status: row.status,
    issuedAt: row.issued_at,
    claimedAt: row.claimed_at,
    revokedAt: row.revoked_at,
  }))
}

/**
 * `GET /api/account/export` -- everything this profile owns, as one JSON file.
 *
 * The email is joined last and only here, because this endpoint IS the
 * requester: there is no path on it that reads somebody else's address. The
 * public `Profile` type still has no email field, deliberately.
 */
export async function handleExportAccount(
  db: D1Database,
  request: Request,
  config: SessionConfig,
  now = new Date().toISOString(),
): Promise<Response> {
  const mine = await requireProfile(db, request, config)
  if (!mine.ok) return mine.response

  const profile = mine.profile
  const [quests, badges, linkedAccounts, wallets, email, aliases] = await Promise.all([
    listQuestsByProfileId(db, profile.id),
    listBadgesForExport(db, profile.id),
    listLinkedAccountsByProfileId(db, profile.id),
    listWallets(db, profile),
    findAccountEmail(db, profile.id),
    db
      .prepare('SELECT handle, created_at FROM handle_alias WHERE profile_id = ? ORDER BY created_at')
      .bind(profile.id)
      .all<{ handle: string; created_at: string }>()
      .then((result) => result.results.map((row) => ({ handle: row.handle, renamedAt: row.created_at }))),
  ])

  const body = {
    exportedAt: now,
    format: 'giftro-export/v1',
    account: { email },
    profile,
    wallets,
    quests,
    badges,
    linkedAccounts: linkedAccounts.map((account) => ({
      provider: account.provider,
      username: account.username,
      verified: account.verified,
      score: account.score,
      linkedAt: account.linkedAt,
      refreshedAt: account.refreshedAt,
    })),
    formerHandles: aliases,
  }

  return json(body, 200, {
    'content-disposition': `attachment; filename="giftro-${profile.handle}.json"`,
    // It carries an email and a wallet list; no cache, no proxy copy.
    'cache-control': 'no-store',
  })
}

/**
 * `POST /api/account/handle` with `{ handle }`.
 *
 * Reserved words, charset and length are `validateHandle`'s, the same rules as
 * claiming one. What is new is the alias: the old handle keeps redirecting and
 * stays unclaimable, and the rename budget in `db/account.ts` caps abuse.
 */
export async function handleRenameHandle(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const mine = await requireProfile(db, request, config)
  if (!mine.ok) return mine.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const raw = isRecord(body.body) ? body.body.handle : undefined
  if (typeof raw !== 'string') {
    return invalidBody([{ field: 'handle', reason: 'REQUIRED' }])
  }

  const parsed = validateHandle(raw)
  if (!parsed.ok) return invalidBody([{ field: 'handle', reason: parsed.reason }])

  if (parsed.handle !== mine.profile.handle && (await isHandleTaken(db, parsed.handle))) {
    return apiError(409, 'HANDLE_TAKEN', `The handle "${parsed.handle}" is already taken.`)
  }

  const result = await renameProfile(db, mine.profile, parsed.handle)
  if (!result.ok) {
    switch (result.reason) {
      case 'SAME_HANDLE':
        return json(mine.profile)
      case 'LIMIT_REACHED':
        return apiError(
          429,
          'RATE_LIMITED',
          'You have changed your handle too many times recently. Try again later.',
        )
      case 'HANDLE_TAKEN':
        return apiError(409, 'HANDLE_TAKEN', `The handle "${parsed.handle}" is already taken.`)
      case 'NOT_FOUND':
        return notFound('profile')
    }
  }

  return json(result.profile)
}
