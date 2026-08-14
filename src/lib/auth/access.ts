/**
 * Cloudflare Access, verified here rather than trusted.
 *
 * Access sits in front of `giftro.dev/admin*` as a Zero Trust policy and stamps
 * every allowed request with a signed JWT. The tempting shortcut is to check
 * that the header is *present* — which is not a gate at all: Access runs on the
 * zone, and the Worker also answers on `*.workers.dev`, where nothing has run
 * in front of it. Anyone who finds that hostname could set the header by hand.
 *
 * So the token is verified properly: RS256 against the team's published keys,
 * with the audience tag of this specific application. That makes the check
 * independent of which hostname the request arrived on.
 *
 * The key set is fetched once and cached in module scope — a Worker isolate
 * serves many requests, and Access rotates keys on the order of weeks.
 */

export type AccessConfig = {
  /** e.g. `giftro.cloudflareaccess.com` — the team domain, no scheme. */
  teamDomain: string
  /** The Access application's Audience tag. */
  aud: string
}

export type AccessIdentity = {
  /** The email the policy matched. Absent for service tokens. */
  email: string | null
  subject: string
}

type Jwks = { keys: JsonWebKey[] }

/** Injectable so the verifier is testable without a network or a real team. */
export type JwksFetcher = (teamDomain: string) => Promise<Jwks>

const CACHE_TTL_MS = 60 * 60 * 1000
let cached: { teamDomain: string; jwks: Jwks; at: number } | null = null

const fetchJwks: JwksFetcher = async (teamDomain) => {
  if (cached && cached.teamDomain === teamDomain && Date.now() - cached.at < CACHE_TTL_MS) {
    return cached.jwks
  }

  const response = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`)
  if (!response.ok) throw new Error(`Access certs returned ${response.status}`)

  const jwks = (await response.json()) as Jwks
  cached = { teamDomain, jwks, at: Date.now() }
  return jwks
}

function decodeBase64Url(part: string): ArrayBuffer {
  const padded = part.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, '='))

  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes.buffer
}

function decodeJson(part: string): Record<string, unknown> | null {
  try {
    return JSON.parse(new TextDecoder().decode(decodeBase64Url(part))) as Record<string, unknown>
  } catch {
    return null
  }
}

/** Tokens are minted and consumed by the same edge, so the allowance is small. */
const CLOCK_SKEW_SECONDS = 60

/**
 * Returns the identity the token proves, or `null` for anything else. Never
 * throws for a bad token — only for a broken key fetch, which is an outage
 * rather than a rejection.
 */
export async function verifyAccessJwt(
  token: string,
  config: AccessConfig,
  jwks: JwksFetcher = fetchJwks,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<AccessIdentity | null> {
  const parts = token.split('.')
  if (parts.length !== 3) return null

  const [rawHeader, rawPayload, rawSignature] = parts
  const header = decodeJson(rawHeader)
  const payload = decodeJson(rawPayload)
  if (!header || !payload) return null

  // Pinned, not read: accepting whatever the token names is how `alg: none` and
  // HS256-with-the-public-key forgeries get in.
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null

  const { keys } = await jwks(config.teamDomain)
  const jwk = keys.find((key) => (key as { kid?: string }).kid === header.kid)
  if (!jwk) return null

  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  )

  const signed = new TextEncoder().encode(`${rawHeader}.${rawPayload}`)
  const verified = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    decodeBase64Url(rawSignature),
    signed,
  )
  if (!verified) return null

  // A valid signature from the right team still is not enough: every Access
  // application in a team is signed by the same keys, so the audience tag is
  // what stops a token minted for some other app from opening this one.
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud]
  if (!audiences.includes(config.aud)) return null
  if (payload.iss !== `https://${config.teamDomain}`) return null

  const exp = typeof payload.exp === 'number' ? payload.exp : 0
  const nbf = typeof payload.nbf === 'number' ? payload.nbf : 0
  if (exp + CLOCK_SKEW_SECONDS <= nowSeconds) return null
  if (nbf - CLOCK_SKEW_SECONDS > nowSeconds) return null
  if (typeof payload.sub !== 'string') return null

  return {
    email: typeof payload.email === 'string' ? payload.email : null,
    subject: payload.sub,
  }
}

/**
 * Access puts the token in a header for anything behind it, and in a cookie for
 * a browser that has already logged in. Either is fine; both are verified.
 */
export function readAccessToken(request: Request): string | null {
  const header = request.headers.get('Cf-Access-Jwt-Assertion')
  if (header) return header

  const cookie = request.headers.get('cookie') ?? ''
  const match = /(?:^|;\s*)CF_Authorization=([^;]+)/.exec(cookie)
  return match ? match[1] : null
}
