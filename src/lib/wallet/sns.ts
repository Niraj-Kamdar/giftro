/**
 * F-101: a wallet's SNS name, wherever identity is shown.
 *
 * There is no SNS dependency in this project, so this uses the public SDK proxy
 * that SNS publishes (`https://sdk-proxy-v2.sns.id`) rather than talking to the
 * on-chain registry itself. `GET /primary-domain/:owner` is the reverse lookup
 * we want -- it returns the wallet's configured primary domain, its TLD-less
 * `reverse` name, and a `stale` flag for "the wallet no longer owns it".
 *
 * Three properties this keeps:
 *
 * - **A name is a nicety, never a fact the page depends on.** Every failure --
 *   timeout, 5xx, malformed JSON, an unknown wallet -- resolves to `null`, and
 *   the caller falls back to the truncated address it already had.
 * - **It is bounded.** The proxy is somebody else's service on somebody else's
 *   RPC; a short timeout plus a per-isolate cache keeps a hung lookup from
 *   holding a page open, and keeps us from asking the same question on every
 *   request.
 * - **It is only ever a display string.** Nothing authorizes against it, and it
 *   is escaped by the renderer like any other text.
 *
 * The suffix is `.sol`: SNS is migrating its canonical TLD to `.sns`, and the
 * reverse name comes back TLD-less. `.sol` is what the roadmap item asks for and
 * what every wallet still displays; when the migration lands this is the one
 * line that changes.
 */

const SNS_API = 'https://sdk-proxy-v2.sns.id'
const TIMEOUT_MS = 800
const CACHE_TTL_MS = 10 * 60 * 1000

const cache = new Map<string, { value: string | null; at: number }>()

/** Tests need a clean cache, and an isolate restarting is the same thing. */
export function clearSnsCache(): void {
  cache.clear()
}

type SnsResponse = {
  s?: unknown
  result?: { reverse?: unknown; stale?: unknown } | null
}

/**
 * `null` means "no name to show", which covers every failure. `fetchImpl` and
 * `now` are injected for the same reason they are in `price.ts`: the branches
 * are response shapes, and none of them should need the network to test.
 */
export async function resolveSnsName(
  wallet: string,
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
): Promise<string | null> {
  // Cheap shape check first: the proxy answers 400 for nonsense, and there is
  // no reason to spend a request learning that.
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) return null

  const cached = cache.get(wallet)
  if (cached && now() - cached.at < CACHE_TTL_MS) return cached.value

  let value: string | null = null
  try {
    const response = await fetchImpl(`${SNS_API}/primary-domain/${wallet}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    // An error status is not an answer, so it is not cached: the next visit
    // should ask again rather than remember an outage for ten minutes.
    if (!response.ok) return null

    const body = (await response.json()) as SnsResponse
    const reverse = body?.result?.reverse
    // A stale reverse name is a name the wallet no longer owns, so showing it
    // would attribute somebody else's identity to this address.
    if (
      body?.s === 'ok' &&
      typeof reverse === 'string' &&
      reverse.length > 0 &&
      body.result?.stale !== true
    ) {
      value = `${reverse}.sol`
    }
  } catch {
    // Timeout, DNS, malformed body -- all "no name to show".
    return null
  }

  cache.set(wallet, { value, at: now() })
  return value
}
