/**
 * The check-in code: generated once, shown once, verified by hash.
 *
 * The plaintext never reaches D1. What is stored is
 * SHA-256(`<event id>:<code>`), so a leaked database row cannot be turned back
 * into a scannable QR, and the event id in the preimage means a code from one
 * event cannot verify at another even if both hashes are exposed.
 *
 * The alphabet is the badge claim alphabet (no 0/O/1/I/L) because this code is
 * also read off a screen and typed by a person when the QR will not scan.
 */

import { CLAIM_CODE_ALPHABET } from '../validation/badge'

export const CHECKIN_CODE_LENGTH = 12

const encoder = new TextEncoder()

export function generateCheckinCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CHECKIN_CODE_LENGTH))
  return Array.from(bytes, (byte) => CLAIM_CODE_ALPHABET[byte % CLAIM_CODE_ALPHABET.length]).join(
    '',
  )
}

export async function hashCheckinCode(eventId: string, code: string): Promise<string> {
  const data = encoder.encode(`${eventId}:${code.trim().toUpperCase()}`)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * Constant-time over the hex digest. A timing side channel on a hash compare is
 * not a realistic attack, but the compare is four lines and the habit is free.
 */
function equalHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index)
  }
  return diff === 0
}

export async function verifyCheckinCode(
  storedHash: string | null,
  eventId: string,
  code: string,
): Promise<boolean> {
  if (!storedHash) return false
  return equalHex(storedHash, await hashCheckinCode(eventId, code))
}

/** The URL the org's QR encodes. Absolute origin so a phone camera opens it. */
export function checkinUrl(origin: string, eventId: string, code: string): string {
  return `${origin}/events/${eventId}/checkin?code=${encodeURIComponent(code)}`
}
