/**
 * Privy identity tokens, verified here rather than trusted — same reasoning as
 * `access.ts`: presence of the header proves nothing, only a valid signature
 * does.
 *
 * This verifies the *identity* token, not the *access* token. The access
 * token's payload carries only the user's Privy DID (`sub`); the identity
 * token additionally carries `linked_accounts`, which is where the connected
 * Solana wallet address actually lives. Verifying the identity token means
 * ownership checks never need a second network call to Privy's server API
 * just to learn which wallet a request is from.
 *
 * Unlike Access, Privy documents no live JWKS endpoint for this — the
 * verification key is a single ES256 (P-256) public key, copied once from
 * the Privy Dashboard (Configuration > App settings) into `PrivyConfig`.
 * That makes this verifier fully synchronous: no key fetch, no cache, no
 * `JwksFetcher` to inject — only the clock needs to be injectable for tests.
 */

import { decodeBase64Url, decodeJson } from './jwt'

export type PrivyConfig = {
  /** The Privy app id — checked against the token's `aud`. */
  appId: string
  /** The ES256 (P-256) public key from Configuration > App settings, as a JWK. */
  verificationKey: JsonWebKey
}

export type PrivyIdentity = {
  /** The user's Privy DID (`sub`). */
  userId: string
  /** The linked Solana wallet address, extracted from `linked_accounts`. */
  walletAddress: string
}

const CLOCK_SKEW_SECONDS = 60

/**
 * Returns the identity the token proves, or `null` for anything else — an
 * invalid signature, a wallet-less account, an expired token. Never throws:
 * there is no network call in here to fail with anything other than a
 * rejection.
 */
export async function verifyPrivyIdentityToken(
  token: string,
  config: PrivyConfig,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<PrivyIdentity | null> {
  const parts = token.split('.')
  if (parts.length !== 3) return null

  const [rawHeader, rawPayload, rawSignature] = parts
  const header = decodeJson(rawHeader)
  const payload = decodeJson(rawPayload)
  if (!header || !payload) return null

  // Pinned, not read — same reasoning as access.ts's `alg` check.
  if (header.alg !== 'ES256') return null

  // An unconfigured deployment (empty PRIVY_VERIFICATION_KEY) has nothing
  // valid to import — that must reject every token, not throw a 500 on the
  // first authenticated request.
  let key: CryptoKey
  try {
    key = await crypto.subtle.importKey(
      'jwk',
      config.verificationKey,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    )
  } catch {
    return null
  }

  // JWS ES256 signatures are the raw r||s concatenation WebCrypto's ECDSA
  // verify expects directly — no DER conversion needed, same as RS256 in
  // access.ts needing no reformatting either.
  const signed = new TextEncoder().encode(`${rawHeader}.${rawPayload}`)
  const verified = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    decodeBase64Url(rawSignature),
    signed,
  )
  if (!verified) return null

  if (payload.iss !== 'privy.io') return null
  if (payload.aud !== config.appId) return null

  const exp = typeof payload.exp === 'number' ? payload.exp : 0
  if (exp + CLOCK_SKEW_SECONDS <= nowSeconds) return null
  if (typeof payload.sub !== 'string') return null

  const walletAddress = extractSolanaWalletAddress(payload.linked_accounts)
  if (!walletAddress) return null

  return { userId: payload.sub, walletAddress }
}

/**
 * `linked_accounts` is a JSON-stringified array of every account (wallet,
 * email, social) linked to the user. Field names here (`type`, `chain_type`
 * vs `chainType`, `address`) are inferred from Privy's general account shape
 * rather than confirmed against a real token — verify this against an actual
 * identity token from the configured Privy app before relying on it, and
 * adjust if the real shape differs.
 */
function extractSolanaWalletAddress(rawLinkedAccounts: unknown): string | null {
  if (typeof rawLinkedAccounts !== 'string') return null

  let accounts: unknown
  try {
    accounts = JSON.parse(rawLinkedAccounts)
  } catch {
    return null
  }
  if (!Array.isArray(accounts)) return null

  for (const account of accounts) {
    if (typeof account !== 'object' || account === null) continue
    const entry = account as Record<string, unknown>
    const chainType = entry.chain_type ?? entry.chainType
    if (entry.type === 'wallet' && chainType === 'solana' && typeof entry.address === 'string') {
      return entry.address
    }
  }
  return null
}

/**
 * Every mutating profile/quest/org-request route needs a `PrivyConfig`, so
 * this is the one place that turns the raw `vars` (typed as the literal `""`
 * they hold until the Privy app is configured — see `wrangler.jsonc`) into
 * one. `verificationKey` is stored JSON-stringified because `vars` values are
 * plain strings.
 */
export function privyConfigFromEnv(env: {
  PRIVY_APP_ID: string
  PRIVY_VERIFICATION_KEY: string
}): PrivyConfig {
  return {
    appId: env.PRIVY_APP_ID,
    verificationKey: env.PRIVY_VERIFICATION_KEY
      ? (JSON.parse(env.PRIVY_VERIFICATION_KEY) as JsonWebKey)
      : ({} as JsonWebKey),
  }
}

/**
 * Privy sends the identity token as a header for a manual fetch, and as a
 * cookie once a browser session exists — same dual-transport shape as
 * `readAccessToken`.
 */
export function readIdentityToken(request: Request): string | null {
  const header = request.headers.get('privy-id-token')
  if (header) return header

  const cookie = request.headers.get('cookie') ?? ''
  const match = /(?:^|;\s*)privy-id-token=([^;]+)/.exec(cookie)
  return match ? decodeURIComponent(match[1]) : null
}
