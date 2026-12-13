/**
 * F-022: linking, unlinking and choosing a primary wallet.
 *
 * The hard part is not the write, it is the proof. A wallet can only be linked
 * by somebody who controls BOTH:
 *
 *   - the profile, proved by the existing SIWS session cookie, and
 *   - the wallet being added, proved by a fresh SIWS signature from it.
 *
 * A session alone is one wallet, so it can only ever prove one of the two.
 * That is why linking asks the *new* wallet to sign a nonce issued by this
 * server while the *owner's* session stays the one authorising the request --
 * and why the session semantics themselves do not change: no cookie is
 * reissued, no wallet becomes signed in as a side effect.
 *
 * The nonce cookie + message-domain check are the same ones `/api/auth/verify`
 * uses (see `siws.ts`): a signature harvested from another site or another
 * moment fails even though the signature itself is valid.
 */

import { isFreshIssuedAt, parseSiwsMessage, verifySiwsSignature } from '../auth/siws'
import { resolveAuthenticatedWallet, type AuthenticatedWallet } from '../auth/ownership'
import {
  clearSessionCookie,
  cookieOptionsFromRequest,
  revokeSessionsFor,
  serializeCookie,
  type SessionConfig,
} from '../auth/session'
import { findProfileByOwnerId, type Profile } from '../db/profile'
import {
  linkWallet,
  listWallets,
  setPrimaryWallet,
  unlinkWallet,
  walletControlsProfile,
} from '../db/wallet'
import { readNonceCookie } from './session'
import { apiError, json, noContent, readJsonBody } from './http'

/** Same denial-of-service bounds as `/api/auth/verify`. */
const MAX_MESSAGE_LENGTH = 1024
const MAX_SIGNATURE_LENGTH = 256
const MAX_LABEL_LENGTH = 40
const NONCE_COOKIE = 'giftro-nonce'

type Mine =
  | { ok: true; profile: Profile; wallet: AuthenticatedWallet }
  | { ok: false; response: Response }

/** Session wallet -> the profile it controls (primary or linked). */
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

  return { ok: true, profile, wallet: auth.wallet }
}

function clearedNonce(request: Request): string {
  return serializeCookie(NONCE_COOKIE, '', {
    maxAge: 0,
    httpOnly: true,
    sameSite: 'Lax',
    secure: cookieOptionsFromRequest(request).secure,
  })
}

/** `GET /api/account/wallets` */
export async function handleListWallets(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const mine = await requireProfile(db, request, config)
  if (!mine.ok) return mine.response

  return json(await listWallets(db, mine.profile))
}

/**
 * `POST /api/account/wallets` with `{ message, signature, label? }`.
 *
 * `message` is a SIWS message for the wallet being added, signed by it, whose
 * nonce came from `POST /api/auth/nonce` in this browser. Ownership of the
 * profile comes from the session, never from the message.
 */
export async function handleLinkWallet(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const mine = await requireProfile(db, request, config)
  if (!mine.ok) return mine.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const record =
    typeof body.body === 'object' && body.body !== null
      ? (body.body as Record<string, unknown>)
      : {}
  const { message, signature } = record
  if (typeof message !== 'string' || typeof signature !== 'string') {
    return apiError(400, 'INVALID_JSON', 'message and signature are required.')
  }
  if (message.length > MAX_MESSAGE_LENGTH || signature.length > MAX_SIGNATURE_LENGTH) {
    return apiError(400, 'INVALID_JSON', 'message or signature is too long.')
  }

  const label =
    typeof record.label === 'string' && record.label.trim()
      ? record.label.trim().slice(0, MAX_LABEL_LENGTH)
      : null

  const fields = parseSiwsMessage(message)
  if (!fields) {
    return apiError(401, 'UNAUTHORIZED', 'Malformed sign-in message.')
  }

  const nonceCookie = readNonceCookie(request)
  if (!nonceCookie || nonceCookie !== fields.nonce) {
    return apiError(401, 'UNAUTHORIZED', 'This request has expired. Try again.')
  }

  const host = new URL(request.url).host
  if (fields.domain !== host || !isFreshIssuedAt(fields.issuedAt)) {
    return apiError(
      401,
      'UNAUTHORIZED',
      'This message is stale or was not for this site.',
    )
  }

  if (!(await verifySiwsSignature({ message, signature, address: fields.address }))) {
    return apiError(401, 'UNAUTHORIZED', 'Invalid signature.')
  }

  const result = await linkWallet(db, mine.profile, fields.address, label)
  if (!result.ok) {
    return result.reason === 'ALREADY_LINKED'
      ? apiError(409, 'ALREADY_EXISTS', 'That wallet is already on this account.')
      : apiError(
          409,
          'ALREADY_EXISTS',
          'That wallet is already attached to another giftro.',
        )
  }

  const wallets = await listWallets(db, mine.profile)
  return json(wallets, 201, { 'set-cookie': clearedNonce(request) })
}

/**
 * `DELETE /api/account/wallets/:address`.
 *
 * The primary is refused: it is `profile.owner_id`, and unlinking it would
 * leave a profile with no owner rather than demoting it. Use set-primary.
 */
export async function handleUnlinkWallet(
  db: D1Database,
  address: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const mine = await requireProfile(db, request, config)
  if (!mine.ok) return mine.response

  if (!(await walletControlsProfile(db, mine.profile, mine.wallet.walletAddress))) {
    return apiError(403, 'FORBIDDEN', 'This wallet does not control this profile.')
  }
  if (mine.profile.ownerId === address) {
    return apiError(
      409,
      'ALREADY_EXISTS',
      'The primary wallet cannot be unlinked. Make another wallet primary first.',
    )
  }

  const removed = await unlinkWallet(db, mine.profile.id, address)
  if (!removed) return apiError(404, 'NOT_FOUND', 'No such linked wallet.')

  // The wallet just lost its claim on this profile; its cookies must not
  // outlive that. If it is the wallet asking, it also loses this session.
  await revokeSessionsFor(config, address)
  const self = address === mine.wallet.walletAddress

  if (self) {
    return new Response(null, {
      status: 204,
      headers: { 'set-cookie': clearSessionCookie(cookieOptionsFromRequest(request)) },
    })
  }
  return noContent()
}

/** `POST /api/account/wallets/:address/primary` */
export async function handleSetPrimaryWallet(
  db: D1Database,
  address: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const mine = await requireProfile(db, request, config)
  if (!mine.ok) return mine.response

  if (!(await walletControlsProfile(db, mine.profile, mine.wallet.walletAddress))) {
    return apiError(403, 'FORBIDDEN', 'This wallet does not control this profile.')
  }

  const result = await setPrimaryWallet(db, mine.profile, address)
  if (!result.ok) {
    return result.reason === 'NO_PRIMARY'
      ? apiError(409, 'FORBIDDEN', 'This profile has no primary wallet to swap.')
      : apiError(404, 'NOT_FOUND', 'That wallet is not linked to this profile.')
  }

  return json(await listWallets(db, result.profile))
}
