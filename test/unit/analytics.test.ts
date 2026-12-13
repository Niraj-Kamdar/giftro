/**
 * The privacy rules are pure functions, so they are tested without D1: what a
 * host is, what counts as a bot, what the salt falls back to, and that the
 * visitor hash is a keyed digest rather than anything reversible.
 */

import { describe, expect, it } from 'vitest'
import {
  analyticsSaltFromEnv,
  dayBucket,
  hostOf,
  isBotUserAgent,
  visitorHash,
} from '../../src/lib/analytics/event'
import { isOutboundHref } from '../../src/lib/analytics/beacon'

describe('dayBucket', () => {
  it('is the UTC date, not the local one', () => {
    expect(dayBucket(new Date('2026-12-13T23:59:59.000Z'))).toBe('2026-12-13')
    expect(dayBucket(new Date('2026-12-14T00:00:00.000Z'))).toBe('2026-12-14')
  })
})

describe('hostOf', () => {
  it('keeps the host and throws away the path, query and credentials', () => {
    expect(hostOf('https://x.com/someone/status/1?s=secret#frag')).toBe('x.com')
    expect(hostOf('http://user:pass@Sub.Example.COM:8080/a')).toBe('sub.example.com')
    expect(hostOf('https://example.com.')).toBe('example.com')
  })

  it('rejects everything that is not an http(s) URL', () => {
    expect(hostOf(null)).toBeNull()
    expect(hostOf('')).toBeNull()
    expect(hostOf('not a url')).toBeNull()
    expect(hostOf('javascript:alert(1)')).toBeNull()
    expect(hostOf('mailto:someone@example.com')).toBeNull()
    expect(hostOf('data:text/html,hello')).toBeNull()
  })
})

describe('isBotUserAgent', () => {
  it('drops crawlers and unfurlers', () => {
    expect(isBotUserAgent('Mozilla/5.0 (compatible; Googlebot/2.1)')).toBe(true)
    expect(isBotUserAgent('Slackbot-LinkExpanding 1.0')).toBe(true)
    expect(isBotUserAgent('HeadlessChrome/120.0.0.0')).toBe(true)
    expect(isBotUserAgent('curl/8.4.0')).toBe(true)
  })

  it('treats a missing user agent as automation', () => {
    expect(isBotUserAgent(null)).toBe(true)
    expect(isBotUserAgent('')).toBe(true)
  })

  it('does not mistake a phone brand for a bot', () => {
    // CUBOT contains "BOT"; a substring check would drop real visitors.
    expect(
      isBotUserAgent(
        'Mozilla/5.0 (Linux; Android 12; CUBOT X19) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36',
      ),
    ).toBe(false)
    expect(
      isBotUserAgent(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1',
      ),
    ).toBe(false)
  })
})

describe('analyticsSaltFromEnv', () => {
  it('prefers its own secret', () => {
    expect(analyticsSaltFromEnv({ ANALYTICS_SALT: 'a', SESSION_SECRET: 's' }, false)).toBe('a')
  })

  it('falls back to the session secret, domain-separated', () => {
    expect(analyticsSaltFromEnv({ SESSION_SECRET: 's' }, false)).toBe('giftro-analytics:s')
  })

  it('records nothing in production without a secret, but works in dev', () => {
    expect(analyticsSaltFromEnv({}, false)).toBeNull()
    expect(analyticsSaltFromEnv({}, true)).toBeTruthy()
  })
})

describe('visitorHash', () => {
  const ip = '203.0.113.99'
  const ua = 'PrivacyTestAgent/1.7 (uniquely-identifiable)'

  it('is a hex digest that carries neither the IP nor the user agent', async () => {
    const hash = await visitorHash('salt', ip, ua, '2026-12-13')
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(hash).not.toContain(ip)
    expect(hash).not.toContain('PrivacyTestAgent')
  })

  it('is stable for the same visitor on the same day', async () => {
    const first = await visitorHash('salt', ip, ua, '2026-12-13')
    const second = await visitorHash('salt', ip, ua, '2026-12-13')
    expect(first).toBe(second)
  })

  it('changes with the day, the address, the agent or the salt', async () => {
    const base = await visitorHash('salt', ip, ua, '2026-12-13')
    expect(await visitorHash('salt', ip, ua, '2026-12-14')).not.toBe(base)
    expect(await visitorHash('salt', '198.51.100.1', ua, '2026-12-13')).not.toBe(base)
    expect(await visitorHash('salt', ip, 'another agent', '2026-12-13')).not.toBe(base)
    expect(await visitorHash('other salt', ip, ua, '2026-12-13')).not.toBe(base)
  })
})

describe('isOutboundHref', () => {
  it('counts only links that leave the sheet for another host', () => {
    expect(isOutboundHref('https://github.com/x', 'giftro.fun')).toBe(true)
    expect(isOutboundHref('https://giftro.fun/blogs', 'giftro.fun')).toBe(false)
    expect(isOutboundHref('/blogs', 'giftro.fun')).toBe(false)
    expect(isOutboundHref('mailto:hi@example.com', 'giftro.fun')).toBe(false)
    expect(isOutboundHref('javascript:alert(1)', 'giftro.fun')).toBe(false)
  })
})
