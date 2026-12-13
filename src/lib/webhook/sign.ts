/**
 * Webhook signing (F-125).
 *
 * Every delivery carries:
 *
 *   x-giftro-signature: t=<unix seconds>,v1=<hex HMAC-SHA256>
 *
 * where the HMAC is over `<t>.<raw body>` -- the timestamp, a literal dot, then
 * the exact bytes that were POSTed. The timestamp is inside the signed string
 * so a captured delivery cannot be replayed under a fresh one, and receivers
 * are expected to reject anything older than a few minutes.
 *
 * This is the same construction Stripe uses, on purpose: it is what people
 * already know how to verify, and the header is self-describing enough that a
 * future scheme can add a `v2=` beside `v1=` without breaking anybody.
 *
 * Nothing here logs. A secret is only ever an argument.
 */

export const SIGNATURE_HEADER = 'x-giftro-signature'
export const EVENT_HEADER = 'x-giftro-event'
export const DELIVERY_HEADER = 'x-giftro-delivery'

/** Five minutes: long enough for a slow receiver, short enough to bound a replay. */
export const SIGNATURE_TOLERANCE_SECONDS = 300

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The `v1` value: HMAC over the timestamped body. */
export async function signWebhookPayload(
  secret: string,
  payload: string,
  timestampSeconds: number,
): Promise<string> {
  return hmacSha256Hex(secret, `${timestampSeconds}.${payload}`)
}

export function signatureHeader(timestampSeconds: number, signature: string): string {
  return `t=${timestampSeconds},v1=${signature}`
}

export type ParsedSignature = { timestamp: number; signatures: string[] }

/** Tolerant of extra entries (`v2=` later), strict about a missing timestamp. */
export function parseSignatureHeader(header: string): ParsedSignature | null {
  let timestamp: number | null = null
  const signatures: string[] = []

  for (const part of header.split(',')) {
    const [name, value] = part.trim().split('=', 2)
    if (!name || !value) continue
    if (name === 't') {
      const parsed = Number(value)
      if (Number.isFinite(parsed) && parsed > 0) timestamp = Math.trunc(parsed)
    } else if (name === 'v1' && /^[0-9a-f]{64}$/.test(value)) {
      signatures.push(value)
    }
  }

  return timestamp === null || signatures.length === 0 ? null : { timestamp, signatures }
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index)
  }
  return diff === 0
}

/**
 * What a receiver does: recompute over the body it received and compare.
 * Exported so the docs' snippet and the tests agree with the deliverer.
 */
export async function verifyWebhookSignature(input: {
  secret: string
  payload: string
  header: string
  now?: number
  toleranceSeconds?: number
}): Promise<boolean> {
  const parsed = parseSignatureHeader(input.header)
  if (!parsed) return false

  const now = Math.floor((input.now ?? Date.now()) / 1000)
  const tolerance = input.toleranceSeconds ?? SIGNATURE_TOLERANCE_SECONDS
  if (Math.abs(now - parsed.timestamp) > tolerance) return false

  const expected = await signWebhookPayload(input.secret, input.payload, parsed.timestamp)
  return parsed.signatures.some((signature) => constantTimeEqualHex(signature, expected))
}
