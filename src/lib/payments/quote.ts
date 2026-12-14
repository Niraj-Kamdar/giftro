/**
 * The payment quote: what a purchase costs in SOL, where to send it, and when
 * that stops being true.
 *
 * Priced on the server, from the same Pyth/CoinGecko feed the mint quote uses,
 * because a client that picks its own exchange rate picks its own price. The
 * quote is stored as opaque JSON on the purchase row (the same shape
 * `banner_config` has) and is therefore re-validated on every read: an older
 * row, or one edited by hand, must degrade to "not payable" rather than throw.
 *
 * `expiresAt` is Unix seconds and is compared with `isQuoteStale` from the mint
 * price module -- one boundary rule for both flows, `>=` not `>`.
 */

import type { MintServerConfig } from '../mint/config'
import { isLikelyAddress } from '../mint/config'
import { fetchSolPrice, usdCentsToLamports } from '../mint/price'
import { isRecord } from '../validation/field'

/**
 * How long a payment quote is good for.
 *
 * Longer than the mint's 30 seconds because this one is paid by a plain wallet
 * approval with no dialog re-fetching behind it, and shorter than "however
 * long the tab stays open" because the SOL figure is a promise. Five minutes is
 * long enough to approve, short enough that the rate has not moved.
 */
export const PAYMENT_QUOTE_TTL_SECONDS = 300

export type PaymentQuote = {
  /** What the wallet must transfer, in lamports. */
  lamports: number
  /** Where it goes. The treasury the server knows, never a body field. */
  treasury: string
  cluster: 'devnet' | 'mainnet-beta'
  /** Public RPC the browser sends through. Never the server's keyed one. */
  rpcUrl: string
  /** Unix seconds; at this instant the quote is no longer good. */
  expiresAt: number
  /** The price the lamports were computed from, in integer cents. */
  priceCents: number
}

/** The cluster's own endpoint, for a quote whose config omitted one. */
function rpcFor(cluster: 'devnet' | 'mainnet-beta', rpcUrl: string): string {
  return rpcUrl.startsWith('https://')
    ? rpcUrl
    : cluster === 'mainnet-beta'
      ? 'https://api.mainnet-beta.solana.com'
      : 'https://api.devnet.solana.com'
}

/**
 * Decodes a stored quote. Every field is checked and the whole thing is null if
 * any is wrong: half a quote is not a quote, and the caller's only safe answer
 * to "pay this" is no.
 */
export function parsePaymentQuote(raw: string | null | undefined): PaymentQuote | null {
  if (!raw) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(parsed)) return null

  const { lamports, treasury, cluster, rpcUrl, expiresAt, priceCents } = parsed
  if (typeof lamports !== 'number' || !Number.isSafeInteger(lamports) || lamports <= 0) return null
  if (typeof treasury !== 'string' || !isLikelyAddress(treasury)) return null
  if (cluster !== 'devnet' && cluster !== 'mainnet-beta') return null
  if (typeof rpcUrl !== 'string' || !rpcUrl.startsWith('https://')) return null
  if (typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) || expiresAt <= 0) {
    return null
  }
  if (typeof priceCents !== 'number' || !Number.isSafeInteger(priceCents) || priceCents <= 0) {
    return null
  }

  return { lamports, treasury, cluster, rpcUrl, expiresAt, priceCents }
}

export function serializePaymentQuote(quote: PaymentQuote): string {
  return JSON.stringify(quote)
}

export type PricePaymentResult =
  | { ok: true; quote: PaymentQuote; solUsd: number }
  | { ok: false; reason: 'PRICE_UNAVAILABLE' | 'INVALID_AMOUNT' }

/**
 * The server-side pricing step. Fetches one SOL/USD price and turns integer
 * cents into lamports with the mint flow's rounding (up), so the two paid
 * surfaces cannot round differently.
 *
 * `fetchImpl` and `now` are injected exactly as they are in `price.ts`, which
 * is what lets the tampering and expiry tests run without a network.
 */
export async function pricePayment(input: {
  priceCents: number
  config: MintServerConfig
  fetchImpl?: typeof fetch
  now?: () => number
}): Promise<PricePaymentResult> {
  const { priceCents, config } = input
  if (!Number.isSafeInteger(priceCents) || priceCents <= 0) {
    return { ok: false, reason: 'INVALID_AMOUNT' }
  }

  const fetchImpl = input.fetchImpl ?? fetch
  const now = input.now ?? Date.now

  const price = await fetchSolPrice(config.priceKeys, fetchImpl, now)
  if (!price.ok) return { ok: false, reason: 'PRICE_UNAVAILABLE' }

  return {
    ok: true,
    solUsd: price.price.usd,
    quote: {
      lamports: usdCentsToLamports(priceCents, price.price.usd),
      treasury: config.treasury,
      cluster: config.cluster,
      rpcUrl: rpcFor(config.cluster, config.publicRpcUrl),
      expiresAt: Math.floor(now() / 1000) + PAYMENT_QUOTE_TTL_SECONDS,
      priceCents,
    },
  }
}
