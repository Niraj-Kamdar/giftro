/**
 * USD → lamports, and the guards around the price it is computed from.
 *
 * This is the arithmetic that decides how much SOL leaves someone's wallet, so
 * the exponent handling and the staleness window are tested against real
 * response shapes rather than trusted to read correctly.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LAMPORTS_PER_SOL,
  SOL_USD_FEED_ID,
  decodePythPrice,
  fetchCoingeckoPrice,
  fetchPythPrice,
  fetchSolPrice,
  formatSol,
  isQuoteStale,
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


/** CoinGecko's `simple/price` shape, trimmed the same way. */
function coingeckoResponse(usd: number, lastUpdatedAt: number) {
  return { solana: { usd, last_updated_at: lastUpdatedAt } }
}

type Route = [fragment: string, respond: (init: RequestInit | undefined) => Response]

/**
 * A fetch that answers by URL, so the fallback chain can be tested for *which*
 * upstream it actually called. Anything unrouted throws rather than returning a
 * default — a test that hits an unexpected host should fail, not pass quietly.
 */
function routedFetch(...routes: Route[]): typeof fetch {
  return (async (input: unknown, init?: RequestInit) => {
    const url = String(input)
    const hit = routes.find(([fragment]) => url.includes(fragment))
    if (!hit) throw new Error(`unexpected fetch: ${url}`)
    return hit[1](init)
  }) as unknown as typeof fetch
}

const json = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), { status })

const NOW_SECONDS = 1_800_000_000
const now = () => NOW_SECONDS * 1000
const PYTH_KEY = 'test-pyth-key'

describe('fetchPythPrice', () => {
  it('reads a fresh price', async () => {
    const result = await fetchPythPrice(
      PYTH_KEY,
      stubFetch(hermesResponse('21712345678', -8, NOW_SECONDS - 2)),
      now,
    )
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.price.usd).toBeCloseTo(217.12345678, 8)
      expect(result.price.source).toBe('pyth')
    }
  })

  /**
   * The regression test for the outage: Hermes went behind an API key on
   * 26 Aug 2026 and every unauthenticated quote started 401ing in production.
   * Both halves matter — the upgraded host and the bearer token.
   */
  it('sends the API key as a bearer token to the upgraded Hermes host', async () => {
    let seenUrl = ''
    let seenInit: RequestInit | undefined
    const capturing = (async (input: unknown, init?: RequestInit) => {
      seenUrl = String(input)
      seenInit = init
      return json(hermesResponse('21712345678', -8, NOW_SECONDS - 2))
    }) as unknown as typeof fetch

    expect((await fetchPythPrice(PYTH_KEY, capturing, now)).ok).toBe(true)
    expect(seenUrl).toContain('https://pyth.dourolabs.app/hermes/v2/updates/price/latest')
    expect(seenUrl).toContain(SOL_USD_FEED_ID)
    expect((seenInit?.headers as Record<string, string>).authorization).toBe(`Bearer ${PYTH_KEY}`)
  })

  it('does not spend a request when there is no key to send', async () => {
    const forbidden = (async () => {
      throw new Error('should not have been called')
    }) as unknown as typeof fetch
    expect(await fetchPythPrice(undefined, forbidden, now)).toEqual({
      ok: false,
      reason: 'UNAVAILABLE',
    })
  })

  it('refuses a price older than the window', async () => {
    const result = await fetchPythPrice(
      PYTH_KEY,
      stubFetch(hermesResponse('21712345678', -8, NOW_SECONDS - 3600)),
      now,
    )
    expect(result).toEqual({ ok: false, reason: 'STALE' })
  })

  it('refuses a price from the future, which means a clock is wrong', async () => {
    const result = await fetchPythPrice(
      PYTH_KEY,
      stubFetch(hermesResponse('21712345678', -8, NOW_SECONDS + 3600)),
      now,
    )
    expect(result).toEqual({ ok: false, reason: 'STALE' })
  })

  // The boundary is inclusive by design (a price exactly at the window is the
  // oldest one still allowed), matching `siws.ts`'s `<= MAX_AGE_MS`. Pinned so
  // an off-by-one in either direction is a failing test, not a silent change.
  it('accepts the window exactly and refuses one second past it', async () => {
    const at = (age: number) =>
      fetchPythPrice(
        PYTH_KEY,
        stubFetch(hermesResponse('21712345678', -8, NOW_SECONDS - age)),
        now,
      )

    expect((await at(60)).ok).toBe(true)
    expect(await at(61)).toEqual({ ok: false, reason: 'STALE' })
    // Symmetric on the future side: -60 is tolerated clock skew, -61 is not.
    expect((await at(-60)).ok).toBe(true)
    expect(await at(-61)).toEqual({ ok: false, reason: 'STALE' })
  })

  it('reports a non-200 as unavailable', async () => {
    expect(await fetchPythPrice(PYTH_KEY, stubFetch({}, false), now)).toEqual({
      ok: false,
      reason: 'UNAVAILABLE',
    })
  })

  it('reports a thrown fetch as unavailable rather than propagating', async () => {
    const throwing = (async () => {
      throw new Error('network down')
    }) as unknown as typeof fetch
    expect(await fetchPythPrice(PYTH_KEY, throwing, now)).toEqual({
      ok: false,
      reason: 'UNAVAILABLE',
    })
  })

  it('reports an unexpected body as malformed', async () => {
    expect(await fetchPythPrice(PYTH_KEY, stubFetch({ parsed: [] }), now)).toEqual({
      ok: false,
      reason: 'MALFORMED',
    })
    expect(await fetchPythPrice(PYTH_KEY, stubFetch({ nonsense: true }), now)).toEqual({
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
    expect(await fetchPythPrice(PYTH_KEY, stubFetch(payload), now)).toEqual({
      ok: false,
      reason: 'MALFORMED',
    })
  })
})

describe('fetchCoingeckoPrice', () => {
  it('reads a price and its timestamp', async () => {
    const result = await fetchCoingeckoPrice(
      'cg-key',
      stubFetch(coingeckoResponse(103.24, NOW_SECONDS - 10)),
      now,
    )
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.price.usd).toBeCloseTo(103.24, 2)
      expect(result.price.publishedAt).toBe(NOW_SECONDS - 10)
      expect(result.price.source).toBe('coingecko')
    }
  })

  it('sends the demo key as a header, keeping it out of the URL', async () => {
    let seenUrl = ''
    let seenInit: RequestInit | undefined
    const capturing = (async (input: unknown, init?: RequestInit) => {
      seenUrl = String(input)
      seenInit = init
      return json(coingeckoResponse(103.24, NOW_SECONDS - 10))
    }) as unknown as typeof fetch

    await fetchCoingeckoPrice('cg-key', capturing, now)
    expect(seenUrl).not.toContain('cg-key')
    expect((seenInit?.headers as Record<string, string>)['x-cg-demo-api-key']).toBe('cg-key')
  })

  /**
   * The reason the fallback has its own window. CoinGecko's demo tier serves
   * from a ~60s cache, so a reading this old is routine — under Pyth's 60s
   * bound the fallback would reject almost everything and never fire.
   */
  it('accepts a reading that would be too old for Pyth', async () => {
    const result = await fetchCoingeckoPrice(
      'cg-key',
      stubFetch(coingeckoResponse(103.24, NOW_SECONDS - 90)),
      now,
    )
    expect(result.ok).toBe(true)
  })

  it('still refuses one past its own window', async () => {
    const result = await fetchCoingeckoPrice(
      'cg-key',
      stubFetch(coingeckoResponse(103.24, NOW_SECONDS - 600)),
      now,
    )
    expect(result).toEqual({ ok: false, reason: 'STALE' })
  })

  it('pins its looser boundary at 300 seconds', async () => {
    const at = (age: number) =>
      fetchCoingeckoPrice('cg-key', stubFetch(coingeckoResponse(103.24, NOW_SECONDS - age)), now)

    expect((await at(300)).ok).toBe(true)
    expect(await at(301)).toEqual({ ok: false, reason: 'STALE' })
  })

  it('refuses a nonsensical price rather than pricing a mint off it', async () => {
    for (const bad of [0, -5]) {
      expect(await fetchCoingeckoPrice('k', stubFetch(coingeckoResponse(bad, NOW_SECONDS)), now)) //
        .toEqual({ ok: false, reason: 'MALFORMED' })
    }
    expect(await fetchCoingeckoPrice('k', stubFetch({ solana: {} }), now)).toEqual({
      ok: false,
      reason: 'MALFORMED',
    })
  })
})

describe('fetchSolPrice', () => {
  const keys = { pyth: PYTH_KEY, coingecko: 'cg-key' }
  const hermes = 'dourolabs'
  const coingecko = 'coingecko'

  beforeEach(() => {
    // The chain logs each failed source on the way past; that is deliberate,
    // but it should not spray through the test output.
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('prefers Pyth and never calls the fallback when it answers', async () => {
    const result = await fetchSolPrice(
      keys,
      routedFetch(
        [hermes, () => json(hermesResponse('21712345678', -8, NOW_SECONDS - 2))],
        [
          coingecko,
          () => {
            throw new Error('fallback should not have been called')
          },
        ],
      ),
      now,
    )
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.price.source).toBe('pyth')
  })

  /** Exactly the production outage: Hermes 401s, and a mint still gets a quote. */
  it('falls back to CoinGecko when Hermes rejects the key', async () => {
    const result = await fetchSolPrice(
      keys,
      routedFetch(
        [hermes, () => new Response('unauthorized', { status: 401 })],
        [coingecko, () => json(coingeckoResponse(103.24, NOW_SECONDS - 90))],
      ),
      now,
    )
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.price.source).toBe('coingecko')
      expect(result.price.usd).toBeCloseTo(103.24, 2)
    }
  })

  it('falls back when Pyth is stale, not just when it errors', async () => {
    const result = await fetchSolPrice(
      keys,
      routedFetch(
        [hermes, () => json(hermesResponse('21712345678', -8, NOW_SECONDS - 3600))],
        [coingecko, () => json(coingeckoResponse(103.24, NOW_SECONDS - 10))],
      ),
      now,
    )
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.price.source).toBe('coingecko')
  })

  it('reaches the fallback with no Pyth key at all', async () => {
    const result = await fetchSolPrice(
      { coingecko: 'cg-key' },
      routedFetch([coingecko, () => json(coingeckoResponse(103.24, NOW_SECONDS - 10))]),
      now,
    )
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.price.source).toBe('coingecko')
  })

  it('refuses to quote when both sources are down', async () => {
    const result = await fetchSolPrice(
      keys,
      routedFetch(
        [hermes, () => new Response('unauthorized', { status: 401 })],
        [coingecko, () => new Response('nope', { status: 503 })],
      ),
      now,
    )
    expect(result).toEqual({ ok: false, reason: 'UNAVAILABLE' })
  })

  /**
   * The outage this exists for was silent: every quote 503'd and the only trace
   * was a prose line nobody could alert on. One JSON line per failed source,
   * then an error-level line with its own event name when both are down.
   */
  it('logs each failure as structured JSON, and alerts when both are down', async () => {
    const warn = vi.mocked(console.warn)
    warn.mockClear()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    await fetchSolPrice(
      keys,
      routedFetch(
        [hermes, () => new Response('unauthorized', { status: 401 })],
        [coingecko, () => new Response('nope', { status: 503 })],
      ),
      now,
    )

    const lines = [...warn.mock.calls, ...error.mock.calls].map(([line]) => JSON.parse(String(line)))
    expect(lines).toEqual([
      { level: 'warn', event: 'mint.price.source_failed', source: 'pyth', reason: 'UNAVAILABLE' },
      {
        level: 'warn',
        event: 'mint.price.source_failed',
        source: 'coingecko',
        reason: 'UNAVAILABLE',
      },
      {
        level: 'error',
        event: 'mint.price.all_sources_failed',
        pyth: 'UNAVAILABLE',
        coingecko: 'UNAVAILABLE',
      },
    ])
    error.mockRestore()
  })

  it('marks a fallback answer as degraded rather than as healthy', async () => {
    const warn = vi.mocked(console.warn)
    warn.mockClear()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    await fetchSolPrice(
      keys,
      routedFetch(
        [hermes, () => new Response('unauthorized', { status: 401 })],
        [coingecko, () => json(coingeckoResponse(103.24, NOW_SECONDS - 10))],
      ),
      now,
    )

    const lines = warn.mock.calls.map(([line]) => JSON.parse(String(line)))
    expect(lines).toContainEqual({
      level: 'warn',
      event: 'mint.price.degraded',
      source: 'coingecko',
      pyth: 'UNAVAILABLE',
    })
    expect(error).not.toHaveBeenCalled()
    error.mockRestore()
  })
})

describe('isQuoteStale', () => {
  // The quote's expiry is an instant, not a second that still counts: at
  // expiresAt the TTL has elapsed. Both sides of the boundary are pinned.
  it('is fresh just before the expiry and stale at it', () => {
    expect(isQuoteStale(1_000, 999)).toBe(false)
    expect(isQuoteStale(1_000, 1_000)).toBe(true)
    expect(isQuoteStale(1_000, 1_001)).toBe(true)
  })
})
