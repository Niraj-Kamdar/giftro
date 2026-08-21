/**
 * USD → lamports, and the guards around the price it is computed from.
 *
 * This is the arithmetic that decides how much SOL leaves someone's wallet, so
 * the exponent handling and the staleness window are tested against real
 * response shapes rather than trusted to read correctly.
 */

import { describe, expect, it } from 'vitest'
import {
  LAMPORTS_PER_SOL,
  SOL_USD_FEED_ID,
  decodePythPrice,
  fetchSolPrice,
  formatSol,
  usdCentsToLamports,
} from '../../src/lib/mint/price'

describe('decodePythPrice', () => {
  it('recombines the mantissa and the negative exponent', () => {
    // $217.12345678 as Pyth actually publishes it.
    expect(decodePythPrice('21712345678', -8)).toBeCloseTo(217.12345678, 8)
  })

  it('rejects a positive exponent, which would inflate the price', () => {
    expect(decodePythPrice('21712345678', 2)).toBeNull()
  })

  it('rejects a non-numeric mantissa', () => {
    expect(decodePythPrice('not-a-number', -8)).toBeNull()
  })

  it('rejects a zero or negative price', () => {
    expect(decodePythPrice('0', -8)).toBeNull()
    expect(decodePythPrice('-100', -8)).toBeNull()
  })
})

describe('usdCentsToLamports', () => {
  it('converts a dollar at a round price', () => {
    // $1 at $200/SOL is 0.005 SOL.
    expect(usdCentsToLamports(100, 200)).toBe(0.005 * LAMPORTS_PER_SOL)
  })

  it('scales with the tier', () => {
    expect(usdCentsToLamports(1000, 200)).toBe(usdCentsToLamports(100, 200) * 10)
  })

  it('sends nothing for a free mint', () => {
    expect(usdCentsToLamports(0, 200)).toBe(0)
  })

  it('rounds up, so the remainder never favours the donor', () => {
    // A price chosen to leave a fractional lamport.
    const lamports = usdCentsToLamports(100, 3)
    expect(lamports).toBe(Math.ceil((1 / 3) * LAMPORTS_PER_SOL))
    expect(Number.isInteger(lamports)).toBe(true)
  })

  it('always returns whole lamports', () => {
    for (const price of [1, 7, 33.33, 217.129, 1999.99]) {
      expect(Number.isInteger(usdCentsToLamports(137, price))).toBe(true)
    }
  })

  it('throws rather than guessing on a nonsense price', () => {
    expect(() => usdCentsToLamports(100, 0)).toThrow()
    expect(() => usdCentsToLamports(100, -5)).toThrow()
    expect(() => usdCentsToLamports(100, Number.NaN)).toThrow()
  })

  it('throws on fractional cents', () => {
    expect(() => usdCentsToLamports(1.5, 200)).toThrow()
  })
})

describe('formatSol', () => {
  it('trims trailing zeros without going scientific', () => {
    expect(formatSol(5_000_000)).toBe('0.005')
    expect(formatSol(1)).toBe('0.000000001')
    expect(formatSol(0)).toBe('0')
  })
})

/** A Hermes response, trimmed to the fields the parser reads. */
function hermesResponse(price: string, expo: number, publishTime: number) {
  return {
    parsed: [
      {
        id: SOL_USD_FEED_ID,
        price: { price, conf: '12345678', expo, publish_time: publishTime },
        ema_price: { price, conf: '12345678', expo, publish_time: publishTime },
      },
    ],
  }
}

function stubFetch(payload: unknown, ok = true): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(payload), { status: ok ? 200 : 503 })) as unknown as typeof fetch
}

describe('fetchSolPrice', () => {
  const NOW_SECONDS = 1_800_000_000
  const now = () => NOW_SECONDS * 1000

  it('reads a fresh price', async () => {
    const result = await fetchSolPrice(
      stubFetch(hermesResponse('21712345678', -8, NOW_SECONDS - 2)),
      now,
    )
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.price.usd).toBeCloseTo(217.12345678, 8)
  })

  it('refuses a price older than the window', async () => {
    const result = await fetchSolPrice(
      stubFetch(hermesResponse('21712345678', -8, NOW_SECONDS - 3600)),
      now,
    )
    expect(result).toEqual({ ok: false, reason: 'STALE' })
  })

  it('refuses a price from the future, which means a clock is wrong', async () => {
    const result = await fetchSolPrice(
      stubFetch(hermesResponse('21712345678', -8, NOW_SECONDS + 3600)),
      now,
    )
    expect(result).toEqual({ ok: false, reason: 'STALE' })
  })

  it('reports a non-200 as unavailable', async () => {
    const result = await fetchSolPrice(stubFetch({}, false), now)
    expect(result).toEqual({ ok: false, reason: 'UNAVAILABLE' })
  })

  it('reports a thrown fetch as unavailable rather than propagating', async () => {
    const throwing = (async () => {
      throw new Error('network down')
    }) as unknown as typeof fetch
    expect(await fetchSolPrice(throwing, now)).toEqual({ ok: false, reason: 'UNAVAILABLE' })
  })

  it('reports an unexpected body as malformed', async () => {
    expect(await fetchSolPrice(stubFetch({ parsed: [] }), now)).toEqual({
      ok: false,
      reason: 'MALFORMED',
    })
    expect(await fetchSolPrice(stubFetch({ nonsense: true }), now)).toEqual({
      ok: false,
      reason: 'MALFORMED',
    })
  })

  it('reports a numeric price field as malformed, not as a price', async () => {
    // Pyth sends the mantissa as a string. A number here means the shape
    // changed, and guessing at it would be guessing at somebody's money.
    const payload = {
      parsed: [{ price: { price: 21712345678, expo: -8, publish_time: NOW_SECONDS } }],
    }
    expect(await fetchSolPrice(stubFetch(payload), now)).toEqual({
      ok: false,
      reason: 'MALFORMED',
    })
  })
})
