/**
 * Recovery tokens, pure half (F-035).
 *
 * The same rule as an API key or an invite code: the token is a bearer
 * credential, so only its SHA-256 is ever stored. It is 32 random bytes,
 * base64url, short-lived, and consumed exactly once by a guarded UPDATE.
 */

/** Long enough for a mail to arrive and be clicked, short enough to matter. */
export const RECOVERY_TTL_MINUTES = 15

function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function generateRecoveryToken(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)))
}

/** SHA-256 hex of the token, domain-separated from every other hash here. */
export async function hashRecoveryToken(token: string): Promise<string> {
  const data = new TextEncoder().encode(`giftro-recovery:${token.trim()}`)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * The address a link was mailed to, hashed with its own domain separation.
 *
 * Stored on the token row so spending the link verifies the inbox it was
 * actually delivered to -- if the owner changed the address in between, the
 * old link must not mark the new one verified.
 */
export async function hashRecoveryAddress(email: string): Promise<string> {
  const data = new TextEncoder().encode(`giftro-recovery-address:${email.trim().toLowerCase()}`)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function recoveryExpiry(now = Date.now()): string {
  return new Date(now + RECOVERY_TTL_MINUTES * 60 * 1000).toISOString()
}

/**
 * The message that goes into the outbox. Deliberately does not name the wallet
 * address: an email may be forwarded, and the address is not needed to click.
 */
export function recoveryEmail(token: string, handle: string, origin: string): {
  subject: string
  body: string
} {
  return {
    subject: `Recover your Giftro account (${handle})`,
    body: [
      `Somebody asked to recover the Giftro account for /${handle}.`,
      '',
      `Open this link within ${RECOVERY_TTL_MINUTES} minutes to sign in:`,
      `${origin}/recover?token=${encodeURIComponent(token)}`,
      '',
      'The link works once. If you did not ask for this, ignore the email;',
      'nothing has changed and the link expires on its own.',
    ].join('\n'),
  }
}
