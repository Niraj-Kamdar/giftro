/**
 * Mints valid session cookies for tests. Much lighter than the old Privy
 * fixture: our session token is an HMAC over the address, not a signature a
 * wallet has to produce, so there is no keypair to generate here at all —
 * just `issueSession` with a throwaway secret. SIWS-signature-specific tests
 * (a real Ed25519 keypair signing a real message) live in `siws.test.ts`,
 * next to the code that verifies them.
 */

import { issueSession, type SessionConfig } from '../../src/lib/auth/session'

const SECRET = 'test-session-secret'

export function authHeaders(token: string): HeadersInit {
  return { cookie: `giftro-session=${encodeURIComponent(token)}` }
}

export function createSessionFixture(): {
  config: SessionConfig
  walletToken: (address: string) => Promise<string>
} {
  const config: SessionConfig = { secret: SECRET }
  return { config, walletToken: (address: string) => issueSession(address, SECRET) }
}
