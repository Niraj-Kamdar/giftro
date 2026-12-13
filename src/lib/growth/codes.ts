/**
 * The code alphabet shared by referral codes and short links.
 *
 * One alphabet, one validator: both are path segments a person may have to
 * read aloud or retype, so the confusable characters (0/o, 1/l/i) are simply
 * not in it. Lowercase only -- the URL is normalised before it is looked up,
 * never after.
 */

/** No 0/o, 1/l/i: a code is something a person may retype from a screenshot. */
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'

export const CODE_MIN_LENGTH = 3
export const CODE_MAX_LENGTH = 32

/** A path segment and nothing else: no slash, dot, percent or query. */
const CODE_SHAPE = /^[a-z0-9][a-z0-9_-]{2,31}$/

/** Crypto-strength, uniformly over the alphabet. */
export function randomCode(length = 8): string {
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  let code = ''
  for (const byte of bytes) code += ALPHABET[byte % ALPHABET.length]
  return code
}

/** What a pasted code is compared as. */
export function normalizeCode(raw: string): string {
  return raw.trim().toLowerCase()
}

/**
 * The one rule for both code kinds. Deliberately strict: a code becomes a
 * path segment and, for short links, part of a redirect URL, so anything that
 * could be read as a scheme, a host or a traversal is refused here rather
 * than escaped later.
 */
export function isValidCode(raw: string): boolean {
  return (
    raw.length >= CODE_MIN_LENGTH &&
    raw.length <= CODE_MAX_LENGTH &&
    CODE_SHAPE.test(raw)
  )
}
