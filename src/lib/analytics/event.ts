/**
 * The privacy core of profile analytics: turn a request into a row key without
 * keeping anything that identifies the person behind it.
 *
 * The visitor key is `HMAC(secret, ip \n user agent \n day)`. An HMAC is not
 * reversible without the secret, the secret never leaves the Worker, and the
 * day is part of the message as well as the row so a hash from one day cannot
 * be matched against another. The result is a pseudonym for "this browser on
 * this network on this day" -- enough to dedupe, useless as a record.
 *
 * Nothing in this module touches D1, so the rules can be tested in isolation
 * from the schema that stores their output.
 */

export type AnalyticsKind = 'VIEW' | 'LINK_CLICK'

export const ANALYTICS_KINDS: readonly AnalyticsKind[] = ['VIEW', 'LINK_CLICK']

/** UTC day bucket. A stored date is a bucket, not an instant. */
export function dayBucket(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10)
}

/**
 * Hostname only, lowercased, trailing dot removed -- never the full URL.
 *
 * Returns `null` for anything that is not an http(s) URL, which is also what
 * rejects `javascript:` and `data:` sources a beacon could otherwise claim.
 */
export function hostOf(value: string | null | undefined): string | null {
  if (!value) return null

  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null

  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  return host.length > 0 && host.length <= 253 ? host : null
}

/**
 * Obvious automation, dropped before anything is written.
 *
 * Word boundaries matter: `bot` must match `Googlebot` and `HeadlessChrome`
 * but not `CUBOT`, which is a phone brand. An absent user agent counts as a
 * bot -- every real browser sends one, and a bare HTTP client does not.
 *
 * This is a cheap filter, not a defence: a headless browser with a spoofed UA
 * gets through. What bounds the damage is the per-visitor daily dedupe, so one
 * caller can add at most one row per day per handle.
 */
const BOT_PATTERN =
  /\b(bot|crawler|spider|crawling|headlesschrome|phantomjs|curl|wget|python-requests|httpclient|facebookexternalhit|slackbot|discordbot|twitterbot|linkedinbot|whatsapp|telegrambot|googlebot|bingbot|yandex|baidu|duckduckbot|semrushbot|ahrefsbot|petalbot|applebot)\b/i

export function isBotUserAgent(userAgent: string | null | undefined): boolean {
  if (!userAgent) return true
  return BOT_PATTERN.test(userAgent)
}

/**
 * The caller's address, used only as hash input and then dropped.
 *
 * Same header order as the rate limiter: Cloudflare sets `CF-Connecting-IP` on
 * everything that reaches a Worker, and the others exist for local dev and
 * `wrangler dev` proxies.
 */
export function clientAddress(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-real-ip') ||
    forwarded ||
    'unknown'
  )
}

export type AnalyticsSecrets = { ANALYTICS_SALT?: string; SESSION_SECRET?: string }

/**
 * The key for the visitor hash.
 *
 * `ANALYTICS_SALT` is the intended secret. Falling back to `SESSION_SECRET`
 * (domain-separated, so the two uses never produce the same MAC) keeps
 * analytics working on a deployment that has not set the new secret yet;
 * rotating the session secret then simply resets dedupe history. With neither,
 * production records nothing rather than hashing with a guessable constant --
 * the same fail-closed shape as an unset `SESSION_SECRET`. Dev gets a fixed
 * string so local development needs no setup.
 */
export function analyticsSaltFromEnv(env: AnalyticsSecrets, dev: boolean): string | null {
  if (env.ANALYTICS_SALT) return env.ANALYTICS_SALT
  if (env.SESSION_SECRET) return `giftro-analytics:${env.SESSION_SECRET}`
  return dev ? 'dev-only-insecure-analytics-salt' : null
}

/** HMAC-SHA256, lowercase hex. The only thing derived from IP/UA that is stored. */
export async function visitorHash(
  salt: string,
  ip: string,
  userAgent: string,
  day: string,
): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(salt),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(`${ip}\n${userAgent}\n${day}`))
  return Array.from(new Uint8Array(mac), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
