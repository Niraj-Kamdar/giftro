/**
 * USD → SOL, because the donation tiers are dollars and the transfer is
 * lamports.
 *
 * The quote is fetched **server-side and handed to the client**, never fetched
 * by the browser. Not for secrecy — the price of SOL is not a secret — but so
 * that the number the user agreed to is a number this server produced and can
 * bound. A client that picks its own exchange rate picks its own donation.
 *
 * Pyth's Hermes endpoint is the source: no key, no account, and it publishes a
 * `publish_time` we can actually refuse to trust when it goes stale. The pure
 * conversion is separated from the fetch so the arithmetic — which is the part
 * that can silently lose money — is testable without a network.
 */

export const LAMPORTS_PER_SOL = 1_000_000_000

/** Pyth's Crypto.SOL/USD feed. A public identifier, not a credential. */
export const SOL_USD_FEED_ID =
  'ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d'

const HERMES_LATEST = 'https://hermes.pyth.network/v2/updates/price/latest'

/**
 * How old a price may be and still be used. SOL can move a percent in a minute;
 * it does not move enough in 60 seconds to make a $1 donation meaningfully
 * wrong, and a tighter window would fail more often than it would protect.
 */
const MAX_PRICE_AGE_SECONDS = 60

/**
 * A quote is only good for as long as the price behind it. The client re-fetches
 * when this lapses rather than letting somebody sit on a stale rate — the mint
 * dialog can be open for a while, and the SOL figure it shows is a promise.
 */
export const QUOTE_TTL_SECONDS = 30

export type SolPrice = {
  /** USD per SOL. */
  usd: number
  /** Unix seconds — when Pyth published it, not when we read it. */
  publishedAt: number
}

export type PriceResult =
  | { ok: true; price: SolPrice }
  | { ok: false; reason: 'UNAVAILABLE' | 'MALFORMED' | 'STALE' }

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
 * `fetchImpl` and `now` are injected so this can be tested against canned
 * responses, including the stale ones that are the whole reason for the check.
 */
export async function fetchSolPrice(
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
): Promise<PriceResult> {
  let payload: unknown
  try {
    const response = await fetchImpl(
      `${HERMES_LATEST}?ids[]=${SOL_USD_FEED_ID}&parsed=true&encoding=hex`,
      { headers: { accept: 'application/json' } },
    )
    if (!response.ok) return { ok: false, reason: 'UNAVAILABLE' }
    payload = await response.json()
  } catch {
    // Network failure, DNS, timeout — all the same to the caller, which is
    // going to refuse to quote either way.
    return { ok: false, reason: 'UNAVAILABLE' }
  }

  const parsed = (payload as { parsed?: unknown })?.parsed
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

  const ageSeconds = Math.floor(now() / 1000) - priceField.publish_time
  // A future timestamp is as untrustworthy as an ancient one — clock skew on
  // either side, and no reason to price a transfer off it.
  if (ageSeconds > MAX_PRICE_AGE_SECONDS || ageSeconds < -MAX_PRICE_AGE_SECONDS) {
    return { ok: false, reason: 'STALE' }
  }

  return { ok: true, price: { usd, publishedAt: priceField.publish_time } }
}
