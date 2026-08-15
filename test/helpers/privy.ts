/**
 * Mints real ES256 (P-256) Privy-shaped identity tokens for tests — same
 * "sign genuine tokens with a throwaway key pair" approach as
 * `test/unit/access.test.ts`, shared here since profile/quest/org-request
 * integration tests all need to mint one to exercise the ownership gate.
 */

const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' } as const

export function encode(value: unknown): string {
  const json = JSON.stringify(value)
  return btoa(json).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export async function generatePrivyKeyPair(): Promise<CryptoKeyPair> {
  return (await crypto.subtle.generateKey(ALGORITHM, true, ['sign', 'verify'])) as CryptoKeyPair
}

export async function exportPrivyVerificationKey(publicKey: CryptoKey): Promise<JsonWebKey> {
  return crypto.subtle.exportKey('jwk', publicKey)
}

export function walletLinkedAccount(address: string): Record<string, unknown> {
  return { type: 'wallet', chain_type: 'solana', address }
}

const KID = 'test-key'

export async function mintPrivyToken(
  payload: Record<string, unknown>,
  options: { header?: Record<string, unknown>; key: CryptoKey },
): Promise<string> {
  const header = { alg: 'ES256', typ: 'JWT', kid: KID, ...options.header }
  const body = `${encode(header)}.${encode(payload)}`

  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    options.key,
    new TextEncoder().encode(body),
  )
  const bytes = String.fromCharCode(...new Uint8Array(signature))

  return `${body}.${btoa(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`
}

export function authHeaders(token: string): HeadersInit {
  return { 'privy-id-token': token }
}

const APP_ID = 'test-app'

/**
 * One throwaway signing key + `PrivyConfig` per test file, with a
 * `walletToken` shorthand for "an identity token proving this wallet" — every
 * ownership-gate integration test needs exactly this, so it is built once
 * here rather than repeated per file. The config's `jwks` is the real Privy
 * app's own throwaway-key stand-in: no test ever calls the live
 * `auth.privy.io` endpoint or needs Privy's actual private key.
 */
export async function createPrivyFixture() {
  const keys = await generatePrivyKeyPair()
  const jwk = await exportPrivyVerificationKey(keys.publicKey)
  const config = {
    appId: APP_ID,
    jwks: async (appId: string) => {
      if (appId !== APP_ID) return { keys: [] }
      return { keys: [{ ...jwk, kid: KID, alg: 'ES256', use: 'sig' }] }
    },
  }

  const walletToken = (walletAddress: string, overrides: Record<string, unknown> = {}) => {
    const now = Math.floor(Date.now() / 1000)
    return mintPrivyToken(
      {
        iss: 'privy.io',
        aud: APP_ID,
        sub: `did:privy:${walletAddress}`,
        exp: now + 3600,
        iat: now,
        linked_accounts: JSON.stringify([walletLinkedAccount(walletAddress)]),
        ...overrides,
      },
      { key: keys.privateKey },
    )
  }

  return { config, walletToken }
}
