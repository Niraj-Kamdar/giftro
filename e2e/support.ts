// Shared setup for the e2e suite: who the browser is signed in as.
//
// There is no wallet to drive in a headless browser, but the session is our own
// HMAC-signed cookie rather than a wallet signature, so a test can mint one with
// the same `issueSession` the server verifies with. That is only possible
// because `dev` falls back to a fixed secret when SESSION_SECRET is unset (see
// `sessionConfigFromEnv`) — against a deployment with a real secret this cannot
// be forged, which is the property being relied on.

import type { BrowserContext } from '@playwright/test'
import { issueSession } from '../src/lib/auth/session'

/** The profile `scripts/seed.sql` creates, and the wallet it records as owner. */
export const DEMO_HANDLE = 'demo-dev'
export const DEMO_WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

/**
 * Must equal the dev fallback in `sessionConfigFromEnv`. If that ever changes,
 * every sign-in step here fails with a 403 rather than quietly passing.
 */
const DEV_SESSION_SECRET = 'dev-only-insecure-session-secret'

/** Installs a valid session cookie, so the edit page sees an owner. */
export async function signIn(context: BrowserContext, baseURL: string): Promise<void> {
  const token = await issueSession(DEMO_WALLET, DEV_SESSION_SECRET)
  await context.addCookies([
    {
      name: 'giftro-session',
      value: encodeURIComponent(token),
      url: baseURL,
      httpOnly: true,
      sameSite: 'Lax',
    },
  ])
}
