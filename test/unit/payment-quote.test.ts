// The payment quote: decoding is defensive, and pricing is the server's.
//
// The interesting cases are the ones a stored row can be: an older shape, a
// hand-edited value, a quote for a different cluster. None may throw, and none
// may be treated as payable.

import { describe, expect, it } from 'vitest'
import {
  PAYMENT_QUOTE_TTL_SECONDS,
  parsePaymentQuote,
  pricePayment,
  serializePaymentQuote,
  type PaymentQuote,
} from '../../src/lib/payments/quote'
import type { MintServerConfig } from '../../src/lib/mint/config'

const TREASURY = 'ARMfZBQW1ThM8GRbpSaiqBbwHpCW7JXfSrR65ivFEzWm'

const config: MintServerConfig = {
  cluster: 'devnet',
  rpcUrl: 'https://rpc.example.test/?key=server',
  publicRpcUrl: 'https://public.example.test',
  treasury: TREASURY,
  collection: null,
  priceKeys: {},
}

const quote: PaymentQuote = {
  lamports: 50_000_000,
  treasury: TREASURY,
  cluster: 'devnet',
  rpcUrl: 'https://public.example.test',
  expiresAt: 1_800_000_000,
  priceCents: 1_000,
}

describe('parsePaymentQuote', () => {
  it('round-trips a good quote', () => {
    expect(parsePaymentQuote(serializePaymentQuote(quote))).toEqual(quote)
  })

  it('refuses absence, junk and non-objects', () => {
    expect(parsePaymentQuote(null)).toBeNull()
    expect(parsePaymentQuote('')).toBeNull()
    expect(parsePaymentQuote('not json')).toBeNull()
    expect(parsePaymentQuote('[]')).toBeNull()
    expect(parsePaymentQuote('"a string"')).toBeNull()
  })

  it('refuses each field when it is wrong', () => {
    const cases: Record<string, unknown>[] = [
      { ...quote, lamports: 0 },
      { ...quote, lamports: -1 },
      { ...quote, lamports: 1.5 },
      { ...quote, lamports: Number.MAX_SAFE_INTEGER + 2 },
      { ...quote, treasury: '' },
      { ...quote, treasury: 'not an address' },
      { ...quote, cluster: 'testnet' },
      { ...quote, rpcUrl: 'http://insecure.example.test' },
      { ...quote, expiresAt: 0 },
      { ...quote, expiresAt: 'soon' },
      { ...quote, priceCents: 0 },
      { ...quote, priceCents: 1.5 },
    ]
    for (const value of cases) {
      expect(parsePaymentQuote(JSON.stringify(value)), JSON.stringify(value)).toBeNull()
    }
  })

  it('keeps the server RPC out of the quote it hands the browser', async () => {
    const nowMs = 1_800_000_000_000
    const priced = await pricePayment({
      priceCents: 100,
      config,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({ solana: { usd: 200, last_updated_at: nowMs / 1000 } }),
        )) as unknown as typeof fetch,
      now: () => nowMs,
    })
    expect(priced.ok).toBe(true)
    if (!priced.ok) return
    expect(priced.quote.rpcUrl).toBe('https://public.example.test')
    expect(priced.quote.rpcUrl).not.toContain('key=server')
  })
})

describe('pricePayment', () => {
  // Every test injects the same clock, so the feed's timestamp is pinned to it
  // rather than to the real one -- otherwise the staleness window would decide
  // whether the test passes.
  const NOW_MS = 1_800_000_000_000
  const NOW_S = NOW_MS / 1000
  const priceFetch = (usd: number, publishedAt = NOW_S) =>
    (async () =>
      new Response(
        JSON.stringify({ solana: { usd, last_updated_at: publishedAt } }),
      )) as unknown as typeof fetch

  it('converts integer cents to lamports at the fetched rate, rounding up', async () => {
    const now = () => NOW_MS
    const priced = await pricePayment({
      priceCents: 1_000,
      config,
      fetchImpl: priceFetch(200),
      now,
    })
    expect(priced.ok).toBe(true)
    if (!priced.ok) return
    // $10 at $200/SOL = 0.05 SOL.
    expect(priced.quote.lamports).toBe(50_000_000)
    expect(priced.quote.priceCents).toBe(1_000)
    expect(priced.quote.treasury).toBe(TREASURY)
    expect(priced.quote.expiresAt).toBe(NOW_S + PAYMENT_QUOTE_TTL_SECONDS)
  })

  it('takes the treasury and cluster from config, never from a caller', async () => {
    const priced = await pricePayment({
      priceCents: 500,
      config: { ...config, cluster: 'mainnet-beta' },
      fetchImpl: priceFetch(150),
      now: () => NOW_MS,
    })
    expect(priced.ok).toBe(true)
    if (!priced.ok) return
    expect(priced.quote.treasury).toBe(TREASURY)
    expect(priced.quote.cluster).toBe('mainnet-beta')
  })

  it('refuses a non-amount instead of pricing it', async () => {
    for (const priceCents of [0, -100, 1.5, Number.NaN]) {
      const priced = await pricePayment({ priceCents, config, fetchImpl: priceFetch(200) })
      expect(priced).toEqual({ ok: false, reason: 'INVALID_AMOUNT' })
    }
  })

  it('reports an unavailable price rather than guessing one', async () => {
    const failing = (async () => new Response('nope', { status: 503 })) as unknown as typeof fetch
    expect(await pricePayment({ priceCents: 100, config, fetchImpl: failing })).toEqual({
      ok: false,
      reason: 'PRICE_UNAVAILABLE',
    })
  })
})
