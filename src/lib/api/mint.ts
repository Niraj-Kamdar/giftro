/**
 * The two requests a mint takes.
 *
 * `GET /api/mint/quote` — what a donation costs right now, priced by us.
 * `POST /api/mint/:handle` — reconcile this profile against the chain.
 *
 * The POST is deliberately *reconcile*, not *record*. Send `{}` and the server
 * goes and looks at what the profile's owner actually holds; send the asset and
 * signature and it takes the faster route of checking that one claim. Either
 * way the answer comes from the chain, so a mint that confirmed is findable
 * whether or not the browser that made it ever reported back, survived the
 * page, or existed at all by the time we asked.
 *
 * The order matters and is the security property: the server quotes, the user's
 * own wallet signs and pays, and then the server *checks the chain* before
 * writing anything down. Nothing in the POST body is trusted except the asset
 * id, and that is used only as the thing to go and look up.
 *
 * What this deliberately does not do is take custody, hold a keypair, or sign
 * on anyone's behalf. The user pays their own rent and sends their own
 * donation; we are a bystander that records the result.
 */

import type { SessionConfig } from '../auth/session'
import { requireProfileOwner } from '../auth/ownership'
import { type ProfileMintWrite, findProfileByHandle, recordProfileMint } from '../db/profile'
import { findProfileAsset, verifyMintedAsset } from '../mint/das'
import { DONATION_TIERS, MAX_DONATION_CENTS, isStorableDonation } from '../mint/donation'
import {
  type MintServerConfig,
  isLikelyAddress,
  metadataPath,
  publicMintConfig,
} from '../mint/config'
import { QUOTE_TTL_SECONDS, fetchSolPrice, usdCentsToLamports } from '../mint/price'
import {
  DONATION_TIERS_KEY,
  ON_RAMP_KEY,
  type MintSettings,
  parseDonationTierInput,
  parseOnRamp,
  readMintSettings,
  writeMintSetting,
} from '../mint/settings'
import { funnelRates, readMintFunnel, recordMintEventSafely } from '../mint/events'
import { notifyProfileMinted } from '../notification/notify'
import { screenAddress } from '../db/moderation'
import { normalizeHandle } from '../validation/handle'
import { apiError, json, notFound, readJsonBody } from './http'

const MINT_OFF = 'Minting is not configured on this deployment.'

/**
 * A priced menu, not just a price. The tiers come back with their lamport
 * amounts already computed so the client never does the conversion — the whole
 * point of quoting server-side is that the arithmetic happens once, here.
 *
 * `customLamportsPerCent` lets the custom field show a live SOL figure as
 * someone types without a round trip per keystroke. It is the same rate the
 * tiers were priced at, so a custom amount and a tier amount cannot disagree.
 *
 * The tiers are read from `mint_setting` by the caller (F-100), so an operator
 * can change them without a deploy; the defaults in `donation.ts` are what an
 * unconfigured deployment quotes.
 */
export type MintQuoteOptions = {
  /** Where the funnel event is written. Omitted in pure tests. */
  db?: D1Database
  /** The profile the quote is for, when the caller said. Attribution only. */
  profileId?: string | null
  settings?: MintSettings
}

export async function handleGetMintQuote(
  config: MintServerConfig | null,
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
  options: MintQuoteOptions = {},
): Promise<Response> {
  if (!config) return apiError(503, 'MINT_UNAVAILABLE', MINT_OFF)

  const price = await fetchSolPrice(config.priceKeys, fetchImpl, now)
  if (!price.ok) {
    // The same failure the structured log alerts on, kept where an admin can
    // see it: "the quote never happened" is a funnel stage, not just a line in
    // a log that may have rotated away by the time somebody asks.
    await recordMintEventSafely(
      options.db,
      { stage: 'FAILURE', profileId: options.profileId ?? null, reason: 'PRICE_UNAVAILABLE' },
      new Date(now()),
    )
    // No price, no quote. Showing a stale or guessed rate would be showing
    // someone a number their wallet is then going to disagree with.
    return apiError(
      503,
      'MINT_UNAVAILABLE',
      'Could not get a current SOL price. Try again in a moment.',
    )
  }

  const tiers = options.settings?.tiers ?? DONATION_TIERS
  const onRamp = options.settings?.onRamp ?? null

  await recordMintEventSafely(
    options.db,
    { stage: 'QUOTE', profileId: options.profileId ?? null },
    new Date(now()),
  )

  return json({
    config: publicMintConfig(config),
    solUsd: price.price.usd,
    // Unix seconds, matching `publishedAt`, so the client compares like with like.
    expiresAt: Math.floor(now() / 1000) + QUOTE_TTL_SECONDS,
    tiers: tiers.map((tier) => ({
      ...tier,
      lamports: usdCentsToLamports(tier.cents, price.price.usd),
    })),
    lamportsPerCent: usdCentsToLamports(100, price.price.usd) / 100,
    maxCents: MAX_DONATION_CENTS,
    // F-098: null when no card on-ramp is configured. The client renders the
    // wallet flow either way and never invents a checkout.
    onRamp,
  })
}

/**
 * Records a mint against a profile, after proving it.
 *
 * Owner-gated through the same `requireProfileOwner` every other write uses, so
 * the wallet recorded as the minter is the session's, never the body's. That
 * pairing is what `verifyMintedAsset` then checks against the chain: the asset
 * must be owned by the wallet that is asking.
 */
export async function handlePostMint(
  db: D1Database,
  handle: string,
  request: Request,
  sessionConfig: SessionConfig,
  mintConfig: MintServerConfig | null,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  if (!mintConfig) return apiError(503, 'MINT_UNAVAILABLE', MINT_OFF)

  const existing = await findProfileByHandle(db, normalizeHandle(handle))
  if (!existing) return notFound('profile')

  const owned = await requireProfileOwner(db, existing, request, sessionConfig)
  if (!owned.ok) return owned.response

  // Already minted, and the caller owns it — this is a retry of a POST that
  // landed, or a second tab. Report the mint rather than an error, because
  // from the user's side nothing went wrong.
  if (owned.profile.mint) {
    return json(owned.profile, 200)
  }

  // F-133: the payment boundary. A denylisted wallet is refused before
  // anything is verified or recorded, and an unreadable list refuses too
  // (fail closed) -- see lib/moderation/sanctions.ts for why this differs
  // from the rate limiter's fail-open.
  const screening = await screenAddress(db, owned.wallet.walletAddress)
  if (!screening.allowed) {
    return screening.reason === 'LISTED'
      ? apiError(403, 'FORBIDDEN', 'This wallet cannot be used for paid minting.')
      : apiError(
          503,
          'MINT_UNAVAILABLE',
          'Minting is temporarily unavailable. Try again in a moment.',
        )
  }

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseMintBody(body.body)
  if (!parsed.ok) return apiError(422, 'VALIDATION_FAILED', parsed.message)

  // F-097: a body naming an asset means the wallet already signed and sent it
  // -- the server never sees the signature itself, only what came back. The
  // reconcile path (`{}`) has no asset and records no SIGNED event, which is
  // honest: nobody signed anything for it.
  if (parsed.value) {
    await recordMintEventSafely(db, {
      stage: 'SIGNED',
      profileId: owned.profile.id,
      asset: parsed.value.asset,
    })
  }

  const resolved = parsed.value
    ? await verifyClaim(mintConfig, owned.wallet.walletAddress, parsed.value, fetchImpl)
    : await discover(mintConfig, owned.wallet.walletAddress, owned.profile.id, fetchImpl)

  if (!resolved.ok) {
    // F-097: the failure is part of the funnel, tagged with the asset when the
    // client named one so a retry of the same failure dedupes.
    await recordMintEventSafely(db, {
      stage: 'FAILURE',
      profileId: owned.profile.id,
      asset: parsed.value?.asset ?? null,
      reason: resolved.reason,
    })
    return mintVerificationError(resolved.reason)
  }

  await recordMintEventSafely(db, {
    stage: 'VERIFIED',
    profileId: owned.profile.id,
    asset: resolved.mint.asset,
  })

  const recorded = await recordProfileMint(db, owned.profile.id, resolved.mint)

  if (!recorded.ok) {
    if (recorded.reason === 'ASSET_TAKEN') {
      await recordMintEventSafely(db, {
        stage: 'FAILURE',
        profileId: owned.profile.id,
        asset: resolved.mint.asset,
        reason: 'ASSET_TAKEN',
      })
      return apiError(409, 'ASSET_TAKEN', 'That asset is already recorded against a profile.')
    }
    // Lost the race to a concurrent confirmation of the same mint. The mint is
    // recorded, so re-read and return it — a success, from where the user sits.
    const current = await findProfileByHandle(db, owned.profile.handle)
    return current ? json(current) : notFound('profile')
  }

  await recordMintEventSafely(db, {
    stage: 'SUCCESS',
    profileId: owned.profile.id,
    asset: resolved.mint.asset,
  })

  await notifyProfileMinted(db, recorded.profile)

  return json(recorded.profile, 201)
}

type ResolvedMint = { ok: true; mint: ProfileMintWrite } | { ok: false; reason: string }

/**
 * The fast path: the client just minted and says what it minted. Cheaper than a
 * wallet-wide scan, and the only path that knows the donation — so it stays,
 * even though `discover` could answer the same question unaided.
 */
async function verifyClaim(
  config: MintServerConfig,
  wallet: string,
  claim: MintBody,
  fetchImpl: typeof fetch,
): Promise<ResolvedMint> {
  const verification = await verifyMintedAsset(
    {
      rpcUrl: config.rpcUrl,
      assetId: claim.asset,
      expectedOwner: wallet,
      expectedCollection: config.collection,
    },
    fetchImpl,
  )

  return verification.ok ? { ok: true, mint: claim } : { ok: false, reason: verification.reason }
}

/**
 * The authoritative path: ask the chain what this profile's owner actually
 * holds, using nothing the client had to remember.
 *
 * This is what makes a mint independent of us. Once the transaction confirms it
 * is a fact, and whether our Worker was alive to hear about it, whether the tab
 * survived, or whether the POST ever left the browser must not change the
 * answer. Anyone who owns the profile can ask, at any time, and get the truth.
 */
async function discover(
  config: MintServerConfig,
  wallet: string,
  profileId: string,
  fetchImpl: typeof fetch,
): Promise<ResolvedMint> {
  const found = await findProfileAsset(
    {
      rpcUrl: config.rpcUrl,
      owner: wallet,
      metadataPath: metadataPath(profileId),
      expectedCollection: config.collection,
    },
    fetchImpl,
  )

  if (!found.ok) return { ok: false, reason: found.reason }

  // Nulls, not zeroes — see `ProfileMintWrite`. The chain shows the asset, not
  // what was paid for it.
  return {
    ok: true,
    mint: {
      asset: found.asset,
      signature: found.signature,
      donationLamports: null,
      donationCents: null,
    },
  }
}

/**
 * `NOT_FOUND` is 409 rather than 404 on purpose: the asset genuinely may not be
 * indexed yet, and the honest instruction is "try again", not "this failed".
 * The client retries this one and only this one.
 */
function mintVerificationError(reason: string): Response {
  const messages: Record<string, [number, string]> = {
    NOT_FOUND: [409, 'That asset is not indexed yet. Give it a moment and try again.'],
    WRONG_OWNER: [403, 'That asset is not owned by the wallet you are signed in with.'],
    WRONG_COLLECTION: [422, 'That asset was not minted by Giftro.'],
    NOT_SOULBOUND: [422, 'That asset is transferable, so it is not a genuine Giftro.'],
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

type MintBody = {
  asset: string
  signature: string
  donationLamports: number
  donationCents: number
}

/**
 * Hand-rolled rather than run through `FieldReader`, because none of these are
 * user-facing form fields — a bad value here is a broken client, not a typo, so
 * there is nothing to hang a per-field message off.
 *
 * The donation figures are *recorded as reported*. They are not enforceable
 * here: what actually moved is in the transaction, and the profile's own owner
 * has no incentive to understate their own donation. Verifying them would mean
 * parsing the transaction's transfer instructions, which buys accuracy in a
 * field nobody is motivated to lie about.
 */
function parseMintBody(
  body: unknown,
): { ok: true; value: MintBody | null } | { ok: false; message: string } {
  const raw = body as Record<string, unknown>
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, message: 'Body must be an object.' }
  }

  // `{}` means "you go and look" — the reconcile path. Distinguished from a
  // malformed claim by emptiness alone, so a client that sends half a mint
  // still gets told its body is wrong rather than silently falling back to a
  // wallet scan that might turn up a *different* asset than the one it meant.
  if (Object.keys(raw).length === 0) return { ok: true, value: null }

  if (typeof raw.asset !== 'string' || !isLikelyAddress(raw.asset)) {
    return { ok: false, message: '`asset` must be a base58 address.' }
  }
  // A signature is base58 of 64 bytes — longer than an address, same alphabet.
  if (typeof raw.signature !== 'string' || raw.signature.length < 64 || raw.signature.length > 96) {
    return { ok: false, message: '`signature` must be a transaction signature.' }
  }
  if (!isStorableDonation(raw.donationCents)) {
    return { ok: false, message: '`donationCents` must be a whole number of cents.' }
  }
  if (
    typeof raw.donationLamports !== 'number' ||
    !Number.isInteger(raw.donationLamports) ||
    raw.donationLamports < 0 ||
    !Number.isSafeInteger(raw.donationLamports)
  ) {
    return { ok: false, message: '`donationLamports` must be a whole number of lamports.' }
  }

  return {
    ok: true,
    value: {
      asset: raw.asset,
      signature: raw.signature,
      donationCents: raw.donationCents,
      donationLamports: raw.donationLamports,
    },
  }
}

/* ── Admin: mint settings and the funnel (F-100, F-097) ────────────────── */

/**
 * Reached only through the Access-gated /api/admin prefix, so identity is
 * already proven by the middleware; these handlers decide nothing about who
 * may call them.
 */
export async function handleAdminGetMintSettings(db: D1Database): Promise<Response> {
  const settings = await readMintSettings(db)
  return json({
    tiers: settings.tiers,
    onRamp: settings.onRamp,
    defaults: { tiers: DONATION_TIERS, onRamp: null },
  })
}

/**
 * Updates either half, or both. Each value is parsed by the same function the
 * reader uses, so an admin cannot store something the quote would then silently
 * ignore -- which would look like the setting simply not working.
 */
export async function handleAdminUpdateMintSettings(
  db: D1Database,
  request: Request,
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const raw = body.body
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return apiError(422, 'VALIDATION_FAILED', 'Body must be an object.')
  }

  const fields = raw as Record<string, unknown>
  if (fields.tiers === undefined && fields.onRamp === undefined) {
    return apiError(422, 'VALIDATION_FAILED', 'Send `tiers`, `onRamp`, or both.')
  }

  // Parse both before writing either: a request that updates the tiers and
  // sends a bad on-ramp must not leave the tiers changed behind a 422.
  const tiers = fields.tiers === undefined ? undefined : parseDonationTierInput(fields.tiers)
  const onRamp = fields.onRamp === undefined ? undefined : parseOnRamp(fields.onRamp)

  const errors = [
    ...(tiers && !tiers.ok ? tiers.errors : []),
    ...(onRamp && !onRamp.ok ? onRamp.errors : []),
  ]
  if (errors.length > 0) return invalidSettings(errors)

  if (tiers?.ok) await writeMintSetting(db, DONATION_TIERS_KEY, tiers.value)
  if (onRamp?.ok) await writeMintSetting(db, ON_RAMP_KEY, onRamp.value)

  return handleAdminGetMintSettings(db)
}

function invalidSettings(errors: { field: string; reason: string }[]): Response {
  return apiError(422, 'VALIDATION_FAILED', 'One or more settings were rejected.', errors)
}

/**
 * The funnel, for the admin mint page and for `curl`. `days` is bounded rather
 * than trusted: an unbounded window would scan the whole table on a range the
 * caller chose.
 */
export async function handleAdminGetMintFunnel(db: D1Database, url: URL): Promise<Response> {
  const rawDays = url.searchParams.get('days')
  const days = rawDays === null ? 30 : Number(rawDays)
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    return apiError(422, 'VALIDATION_FAILED', '`days` must be an integer from 1 to 365.')
  }

  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
  const funnel = await readMintFunnel(db, since)
  return json({ days, ...funnel, rates: funnelRates(funnel) })
}
