/**
 * USD → SOL, because the donation tiers are dollars and the transfer is
 * lamports.
 *
 * The quote is fetched **server-side and handed to the client**, never fetched
 * by the browser. Not for secrecy — the price of SOL is not a secret — but so
 * that the number the user agreed to is a number this server produced and can
 * bound. A client that picks its own exchange rate picks its own donation.
 *
 * Pyth's Hermes endpoint is the primary source, because it publishes a
 * `publish_time` we can actually refuse to trust when it goes stale. It is no
 * longer free: the Pyth Core upgrade of **26 August 2026** put Hermes behind an
 * API key, and an unauthenticated read now 401s. That outage is what this
 * module's fallback exists for — CoinGecko answers the same question with a
 * coarser timestamp, so a lapsed key or a Pyth incident degrades the quote
 * instead of taking minting down.
 *
 * The pure conversion is separated from the fetches so the arithmetic — which
 * is the part that can silently lose money — is testable without a network.
 */

export const LAMPORTS_PER_SOL = 1_000_000_000

/** Pyth's Crypto.SOL/USD feed. A public identifier, not a credential. */
export const SOL_USD_FEED_ID =
  'ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d'

/**
 * The post-upgrade Hermes host. `hermes.pyth.network` still answers a keyed
 * request today, but the migration names this one and the old host is the one
 * that will be retired, so point at the target rather than the reprieve.
 */
const HERMES_LATEST = 'https://pyth.dourolabs.app/hermes/v2/updates/price/latest'

const COINGECKO_SIMPLE = 'https://api.coingecko.com/api/v3/simple/price'

/**
 * How old a Pyth price may be and still be used. SOL can move a percent in a
 * minute; it does not move enough in 60 seconds to make a $1 donation
 * meaningfully wrong, and a tighter window would fail more often than it would
 * protect.
 */
const MAX_PRICE_AGE_SECONDS = 60

/**
 * The same bound for the fallback, and deliberately five times looser.
 * CoinGecko's demo tier refreshes roughly once a minute and reports
 * `last_updated_at` from *its* cache, so readings routinely arrive already 60–90
 * seconds old — under the Pyth window this source would reject nearly every
 * response and be no fallback at all. Five minutes of drift on a donation
 * priced in whole dollars is worth far less than the mint it keeps working.
 *
 * ponytail: a fixed window, tuned to the demo tier. If the CoinGecko plan ever
 * changes, retune it here rather than adding per-source config.
 */
const MAX_FALLBACK_PRICE_AGE_SECONDS = 300

/**
 * A quote is only good for as long as the price behind it. The client re-fetches
 * when this lapses rather than letting somebody sit on a stale rate — the mint
 * dialog can be open for a while, and the SOL figure it shows is a promise.
 */
export const QUOTE_TTL_SECONDS = 30

/** Which upstream answered. Recorded so a silent degradation is still visible. */
export type PriceSource = 'pyth' | 'coingecko'

export type SolPrice = {
  /** USD per SOL. */
  usd: number
  /** Unix seconds — when the source published it, not when we read it. */
  publishedAt: number
  source: PriceSource
}

export type PriceFailure = 'UNAVAILABLE' | 'MALFORMED' | 'STALE'

export type PriceResult = { ok: true; price: SolPrice } | { ok: false; reason: PriceFailure }

/** Server-side credentials for the two price sources. Both optional; see `fetchSolPrice`. */
export type PriceKeys = {
  /** Pyth API key. Without it Hermes 401s, so an absent key skips Pyth entirely. */
  pyth?: string
  /** CoinGecko demo key. Without it CoinGecko still answers, just rate-limited by IP. */
  coingecko?: string
}

/**
 * Pyth reports a price as an integer plus a base-10 exponent (`12345678` with
 * `expo: -8` is `0.12345678`), which is how it avoids shipping floats over the
 * wire. Recombining them is the one place a misread exponent would be a
 * thousand-fold error, so it is its own function with its own test.
 */
export function decodePythPrice(rawPrice: string, expo: number): number | null {
  const mantissa = Number(rawPrice)
  if (!Number.isFinite(mantissa)) return null
  if (!Number.isInteger(expo) || expo > 0 || expo < -18) return null

  const value = mantissa * 10 ** expo
  return Number.isFinite(value) && value > 0 ? value : null
}

/**
 * Cents → lamports at a given SOL price.
 *
 * Rounds **up**. A sub-lamport remainder is worth nothing to anyone, and
 * rounding a donation down to land a dust saving on the donor's side would be
 * the wrong direction to be imprecise in.
 */
export function usdCentsToLamports(cents: number, solUsd: number): number {
  if (!Number.isInteger(cents) || cents < 0) {
    throw new Error(`Donation must be a whole number of cents, got ${cents}.`)
  }
  if (!Number.isFinite(solUsd) || solUsd <= 0) {
    throw new Error(`SOL price must be positive, got ${solUsd}.`)
  }
  if (cents === 0) return 0

  return Math.ceil((cents / 100 / solUsd) * LAMPORTS_PER_SOL)
}

/** `4600000` → `"0.0046"`. Trailing zeros trimmed; never scientific notation. */
export function formatSol(lamports: number): string {
  if (lamports === 0) return '0'
  const sol = lamports / LAMPORTS_PER_SOL
  // 9 decimals is the full precision of a lamport; anything beyond is noise.
  return sol.toFixed(9).replace(/0+$/, '').replace(/\.$/, '')
}

/**
 * A future timestamp is as untrustworthy as an ancient one — clock skew on
 * either side, and no reason to price a transfer off it. Hence the symmetry.
 */
function isStale(publishedAt: number, maxAgeSeconds: number, now: () => number): boolean {
  const ageSeconds = Math.floor(now() / 1000) - publishedAt
  return ageSeconds > maxAgeSeconds || ageSeconds < -maxAgeSeconds
}

/** Reads a JSON body, collapsing every transport failure into `UNAVAILABLE`. */
async function getJson(
  url: string,
  headers: Record<string, string>,
  fetchImpl: typeof fetch,
): Promise<{ ok: true; body: unknown } | { ok: false; reason: PriceFailure }> {
  try {
    const response = await fetchImpl(url, { headers: { accept: 'application/json', ...headers } })
    if (!response.ok) return { ok: false, reason: 'UNAVAILABLE' }
    return { ok: true, body: await response.json() }
  } catch {
    // Network failure, DNS, timeout — all the same to the caller, which is
    // going to refuse to quote either way.
    return { ok: false, reason: 'UNAVAILABLE' }
  }
}

/**
 * `fetchImpl` and `now` are injected so this can be tested against canned
 * responses, including the stale ones that are the whole reason for the check.
 */
export async function fetchPythPrice(
  apiKey: string | undefined,
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
): Promise<PriceResult> {
  // Hermes 401s without a key, so an unkeyed deployment should spend the
  // round trip on the fallback instead of on a certain rejection.
  if (!apiKey) return { ok: false, reason: 'UNAVAILABLE' }

  const fetched = await getJson(
    `${HERMES_LATEST}?ids[]=${SOL_USD_FEED_ID}&parsed=true&encoding=hex`,
    { authorization: `Bearer ${apiKey}` },
    fetchImpl,
  )
  if (!fetched.ok) return fetched

  const parsed = (fetched.body as { parsed?: unknown })?.parsed
  const entry = Array.isArray(parsed) ? parsed[0] : undefined
  const priceField = (entry as { price?: unknown })?.price as
    | { price?: unknown; expo?: unknown; publish_time?: unknown }
    | undefined

  if (
    typeof priceField?.price !== 'string' ||
    typeof priceField.expo !== 'number' ||
    typeof priceField.publish_time !== 'number'
  ) {
    return { ok: false, reason: 'MALFORMED' }
  }

  const usd = decodePythPrice(priceField.price, priceField.expo)
  if (usd === null) return { ok: false, reason: 'MALFORMED' }

  if (isStale(priceField.publish_time, MAX_PRICE_AGE_SECONDS, now)) {
    return { ok: false, reason: 'STALE' }
  }

  return { ok: true, price: { usd, publishedAt: priceField.publish_time, source: 'pyth' } }
}

/**
 * The fallback. CoinGecko sends a plain USD number rather than Pyth's
 * mantissa-and-exponent pair, so there is no exponent to misread here — but the
 * number is still someone's money, so it gets the same finite-and-positive
 * check the decoder applies.
 *
 * The key travels as a header, not the query parameter CoinGecko also accepts:
 * URLs end up in logs and error traces, and headers do not.
 */
export async function fetchCoingeckoPrice(
  apiKey: string | undefined,
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
): Promise<PriceResult> {
  const fetched = await getJson(
    `${COINGECKO_SIMPLE}?ids=solana&vs_currencies=usd&include_last_updated_at=true`,
    apiKey ? { 'x-cg-demo-api-key': apiKey } : {},
    fetchImpl,
  )
  if (!fetched.ok) return fetched

  const solana = (fetched.body as { solana?: unknown })?.solana as
    | { usd?: unknown; last_updated_at?: unknown }
    | undefined

  if (typeof solana?.usd !== 'number' || typeof solana.last_updated_at !== 'number') {
    return { ok: false, reason: 'MALFORMED' }
  }
  if (!Number.isFinite(solana.usd) || solana.usd <= 0) return { ok: false, reason: 'MALFORMED' }

  if (isStale(solana.last_updated_at, MAX_FALLBACK_PRICE_AGE_SECONDS, now)) {
    return { ok: false, reason: 'STALE' }
  }

  return {
    ok: true,
    price: { usd: solana.usd, publishedAt: solana.last_updated_at, source: 'coingecko' },
  }
}

/**
 * A quote is good until its expiry instant, not through it: `expiresAt` is
 * issued-at plus the TTL, so at exactly that second the TTL has elapsed.
 * `>=` rather than `>` is the boundary this pins -- a client checking `>` uses
 * one extra second of a price it promised not to.
 */
export function isQuoteStale(
  expiresAt: number,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  return nowSeconds >= expiresAt
}

/**
 * A price failure, as one JSON line rather than prose.
 *
 * Workers Logs keeps the fields searchable and a log-based alert can match on
 * `event`, which a sentence with a reason interpolated into it cannot offer.
 */
function logPrice(
  level: 'warn' | 'error',
  event: string,
  fields: Record<string, unknown>,
): void {
  const line = JSON.stringify({ level, event, ...fields })
  if (level === 'error') console.error(line)
  else console.warn(line)
}

/**
 * Pyth first, CoinGecko if Pyth cannot answer.
 *
 * Both failures are logged rather than collapsed, because the 503 the caller
 * returns says only "no price" — which is how a vendor putting its API behind a
 * key looked identical to a passing blip until a user screenshotted it. The
 * reported reason is the fallback's: it is the last thing tried, and the one
 * whose failure actually decided the outcome.
 *
 * Every failure is one structured line, and both failing is an `error` with its
 * own event name: that is the line to alert on, and it is deliberately louder
 * than the degraded case where the fallback answered.
 */
export async function fetchSolPrice(
  keys: PriceKeys = {},
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
): Promise<PriceResult> {
  const pyth = await fetchPythPrice(keys.pyth, fetchImpl, now)
  if (pyth.ok) return pyth
  logPrice('warn', 'mint.price.source_failed', { source: 'pyth', reason: pyth.reason })

  const fallback = await fetchCoingeckoPrice(keys.coingecko, fetchImpl, now)
  if (fallback.ok) {
    // Degraded, not broken. Recorded so a permanent dependency on the fallback
    // does not look like a healthy primary.
    logPrice('warn', 'mint.price.degraded', { source: 'coingecko', pyth: pyth.reason })
    return fallback
  }

  logPrice('warn', 'mint.price.source_failed', {
    source: 'coingecko',
    reason: fallback.reason,
  })
  logPrice('error', 'mint.price.all_sources_failed', {
    pyth: pyth.reason,
    coingecko: fallback.reason,
  })
  return fallback
}
