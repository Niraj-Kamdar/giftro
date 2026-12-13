/**
 * Invite codes, pure half (F-034).
 *
 * The same shape as an API key: the plaintext is shown once, only a hash is
 * stored, and the hash is domain-separated so a digest from this scheme can
 * never be confused with one from another. Normalisation strips formatting, so
 * a code read off a screen and typed with or without dashes is the same code.
 */

const PREFIX = 'GIFTRO'
/** No 0/O/1/I: these get read aloud and retyped. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const GROUPS = 4
const GROUP_SIZE = 5

/** A fresh code, formatted for display: `GIFTRO-XXXXX-XXXXX-XXXXX-XXXXX`. */
export function generateInviteCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(GROUPS * GROUP_SIZE))
  const body = Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join('')
  const groups = body.match(new RegExp(`.{1,${GROUP_SIZE}}`, 'g')) ?? []

  return [PREFIX, ...groups].join('-')
}

/**
 * Uppercase alphanumerics only. The hash is over this form, so the dashes are
 * presentation and a code pasted from an email is accepted either way.
 */
export function normalizeInviteCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/** SHA-256 hex of the normalised code, with a domain separator. */
export async function hashInviteCode(raw: string): Promise<string> {
  const data = new TextEncoder().encode(`giftro-invite:${normalizeInviteCode(raw)}`)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
