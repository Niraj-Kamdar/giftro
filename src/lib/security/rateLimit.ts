/**
 * Coarse abuse protection, not a quota.
 *
 * Fixed-window counters kept in the SESSION KV namespace: one key per
 * (bucket, client, window), incremented by read-then-write. That is enough to
 * blunt a scripted flood of nonce requests, profile spam or OG renders, and it
 * is deliberately not a precise limiter, because KV is eventually consistent:
 *
 * - Two requests in the same window can both read the same count and both
 *   write count+1, so a burst can undercount. The window cap is a ceiling in
 *   the steady state, not an invariant under concurrency.
 * - A counter written in one Cloudflare location is not immediately visible in
 *   another, so an attacker spraying requests across colos gets more than
 *   `limit` per window.
 *
 * Anything that needs an exact quota has to be built on Durable Objects (one
 * object per key, serialised writes) or the Rate Limiting binding. This module
 * is the cheap version: no extra binding, no state beyond a KV key that expires
 * on its own, and a fail-open policy so a KV outage cannot lock people out of
 * signing in.
 *
 * The window is aligned to epoch time rather than started on first request, so
 * a key needs no bookkeeping beyond its own counter and `retryAfter` is simply
 * the distance to the next boundary.
 */

import { apiError } from '../api/http'
import type { KvLike } from './kv'

export type RateLimitPolicy = {
  /** Requests allowed per client per window. */
  limit: number
  windowSeconds: number
}

/**
 * Per-IP budgets, one bucket per expensive surface rather than one global
 * number: signing in and rendering a 1200×630 PNG have nothing to do with each
 * other, and a shared budget would let OG traffic lock out logins.
 *
 * Auth is the strictest because it is the only unauthenticated endpoint that
 * does real work (Ed25519 verification) and the one worth guessing at. The
 * read-only surfaces are looser so a person scrolling search or a chat client
 * unfurling a link never notices them.
 */
export const RATE_LIMIT_POLICIES = {
  /** Nonce issuance: cheap, but it is the first step of every login attempt. */
  'auth:nonce': { limit: 20, windowSeconds: 60 },
  /** Signature verification: the expensive half of login, so the tightest. */
  'auth:verify': { limit: 10, windowSeconds: 60 },
  /** Profile creation also needs a session; this stops a scripted row flood. */
  'profile:create': { limit: 5, windowSeconds: 60 },
  /** Uploads write to R2; a session is required, this bounds a runaway client. */
  upload: { limit: 20, windowSeconds: 60 },
  /** Public search is read-only and debounced in the UI. */
  search: { limit: 60, windowSeconds: 60 },
  /** Mint quotes hit two upstream price feeds. */
  'mint:quote': { limit: 30, windowSeconds: 60 },
  /** Purchase quotes and payment proofs both touch the price feed or the RPC. */
  payment: { limit: 30, windowSeconds: 60 },
  /** Reports need a session and a profile, but a script with one can still flood the queue. */
  report: { limit: 5, windowSeconds: 60 },
  /** Aura refresh hits GitHub twice per linked account on shared anonymous quota. */
  'aura:refresh': { limit: 10, windowSeconds: 60 },
  /** Check-in redeems a per-event secret; a session is required, this bounds guessing. */
  'event:checkin': { limit: 10, windowSeconds: 60 },
  /** OG cards are the most expensive render and are fetched by unfurlers. */
  og: { limit: 120, windowSeconds: 60 },
  /** Recovery mails on behalf of any address; a script must not flood the outbox. */
  'recovery:request': { limit: 5, windowSeconds: 60 },
  /** One token guess per second is already generous for a 256-bit link. */
  'recovery:verify': { limit: 10, windowSeconds: 60 },
  /** Anonymous free-text writes: enough for a real note, not for a script. */
  feedback: { limit: 5, windowSeconds: 60 },
  /** A partner application is a considered write, not a retry loop. */
  'partner:apply': { limit: 3, windowSeconds: 3600 },
} as const satisfies Record<string, RateLimitPolicy>

export type RateLimitBucket = keyof typeof RATE_LIMIT_POLICIES

export type RateLimitResult =
  | { allowed: true; remaining: number }
  | { allowed: false; remaining: 0; retryAfterSeconds: number }

/** KV refuses an expirationTtl under 60 seconds; a shorter window still needs one. */
const MIN_KV_TTL_SECONDS = 60

const PREFIX = 'rate-limit'

/**
 * Who the bucket belongs to. Cloudflare sets `CF-Connecting-IP` on every
 * request that reaches a Worker, so it is the one that counts; the others are
 * for local dev and `wrangler dev` proxies, where it may be absent. The final
 * fallback lumps every anonymous local caller together, which only matters on
 * a developer machine.
 */
export function clientKey(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-real-ip') ||
    forwarded ||
    'local'
  )
}

/**
 * Which limiter, if any, a request belongs to. Paths are matched exactly (or
 * by prefix for the per-handle OG route) and only for the method that does the
 * work, so a GET on a POST-only auth route is not billed against its budget.
 */
export function rateLimitBucketFor(request: Request): RateLimitBucket | null {
  const { pathname } = new URL(request.url)
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  const method = request.method.toUpperCase()

  if (path === '/api/auth/nonce' && method === 'POST') return 'auth:nonce'
  if (path === '/api/auth/verify' && method === 'POST') return 'auth:verify'
  if (path === '/api/profile' && method === 'POST') return 'profile:create'
  if (path === '/api/upload' && method === 'POST') return 'upload'
  if (path === '/api/search' && method === 'GET') return 'search'
  if (path === '/api/mint/quote' && method === 'GET') return 'mint:quote'
  if (path === '/api/vouch/purchases' && method === 'POST') return 'payment'
  if (/^\/api\/vouch\/purchases\/[^/]+\/verify$/.test(path) && method === 'POST') return 'payment'
  if (path === '/api/subscription/quote' && method === 'POST') return 'payment'
  if (path === '/api/subscription/verify' && method === 'POST') return 'payment'
  if (path === '/api/report' && method === 'POST') return 'report'
  if (path === '/api/aura/refresh' && method === 'POST') return 'aura:refresh'
  if (/^\/api\/event\/[^/]+\/checkin$/.test(path) && method === 'POST') return 'event:checkin'
  if (path === '/api/recovery/request' && method === 'POST') return 'recovery:request'
  if (path === '/api/recovery/verify' && method === 'POST') return 'recovery:verify'
  if (path === '/api/partner-request' && method === 'POST') return 'partner:apply'
  if (path.startsWith('/api/og/') && method === 'GET') return 'og'

  return null
}

/**
 * Counts one request against its bucket. A malformed counter is treated as
 * zero rather than trusted, and a KV failure fails **open**: rate limiting is
 * abuse protection, and taking sign-in down because the counter store hiccuped
 * would be the worse failure.
 */
export async function checkRateLimit(
  store: KvLike,
  request: Request,
  bucket: RateLimitBucket,
  now = Date.now(),
): Promise<RateLimitResult> {
  const policy = RATE_LIMIT_POLICIES[bucket]
  const windowMs = policy.windowSeconds * 1000
  const windowStart = Math.floor(now / windowMs) * windowMs
  const retryAfterSeconds = Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000))

  const key = `${PREFIX}:${bucket}:${clientKey(request)}:${windowStart}`

  let count = 0
  try {
    const raw = await store.get(key)
    const parsed = raw === null ? 0 : Number(raw)
    count = Number.isInteger(parsed) && parsed >= 0 ? parsed : 0

    if (count >= policy.limit) {
      return { allowed: false, remaining: 0, retryAfterSeconds }
    }

    await store.put(key, String(count + 1), {
      // The key belongs to this window only; expiring it a little late is
      // harmless, expiring it early would reset the window.
      expirationTtl: Math.max(MIN_KV_TTL_SECONDS, policy.windowSeconds),
    })
  } catch {
    // See the fail-open note above. No key or value is logged: the key
    // contains a client IP, and that is not ours to write into a log line.
    console.warn('[rate-limit] counter store unavailable; allowing request')
    return { allowed: true, remaining: policy.limit }
  }

  return { allowed: true, remaining: policy.limit - count - 1 }
}

/**
 * The same check, as the response a route can return directly: `null` means
 * allowed, a 429 with the standard error envelope and `Retry-After` means not.
 */
export async function enforceRateLimit(
  store: KvLike,
  request: Request,
  bucket: RateLimitBucket,
  now = Date.now(),
): Promise<Response | null> {
  const result = await checkRateLimit(store, request, bucket, now)
  if (result.allowed) return null

  const policy = RATE_LIMIT_POLICIES[bucket]
  return apiError(
    429,
    'RATE_LIMITED',
    'Too many requests. Try again in a moment.',
    undefined,
    {
      'retry-after': String(result.retryAfterSeconds),
      'x-ratelimit-limit': String(policy.limit),
      'x-ratelimit-remaining': '0',
    },
  )
}
