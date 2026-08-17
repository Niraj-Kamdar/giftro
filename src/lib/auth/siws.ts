/**
 * Sign-in-with-Solana: the message a wallet signs, and its verification.
 *
 * A Solana address IS a base58-encoded Ed25519 public key, so verification
 * needs no server-side key store — the address in the message doubles as the
 * key to verify against. Workers' Web Crypto supports the `Ed25519` algorithm
 * name natively (not the legacy `NODE-ED25519`), so this is one
 * `crypto.subtle.verify` call with no dependency.
 *
 * `parseSiwsMessage` never trusts the client's *claim* about what it signed —
 * the signature is checked over the exact text the client sent, and the
 * caller (see `src/lib/api/session.ts`) separately checks that the parsed
 * `domain`/`nonce`/`issuedAt` are ones this server actually issued and are
 * still fresh. A signature harvested from another site or an hour ago fails
 * that check even though the signature itself is valid.
 */

const STATEMENT = 'Sign in to Giftro.'
const VERSION = '1'

export type SiwsMessageFields = {
  domain: string
  address: string
  statement: string
  uri: string
  version: string
  nonce: string
  issuedAt: string
}

export function buildSiwsMessage(fields: {
  domain: string
  address: string
  nonce: string
  issuedAt: string
  uri: string
}): string {
  return `${fields.domain} wants you to sign in with your Solana account:
${fields.address}

${STATEMENT}

URI: ${fields.uri}
Version: ${VERSION}
Nonce: ${fields.nonce}
Issued At: ${fields.issuedAt}`
}

const MESSAGE_PATTERN =
  /^(.+) wants you to sign in with your Solana account:\n(.+)\n\n(.+)\n\nURI: (.+)\nVersion: (.+)\nNonce: (.+)\nIssued At: (.+)$/

/** Structured fields, or `null` for anything that doesn't match the exact shape `buildSiwsMessage` produces. */
export function parseSiwsMessage(text: string): SiwsMessageFields | null {
  const match = MESSAGE_PATTERN.exec(text)
  if (!match) return null

  const [, domain, address, statement, uri, version, nonce, issuedAt] = match
  return { domain, address, statement, uri, version, nonce, issuedAt }
}

/** Forward tolerance for clock drift between the client that stamped `issuedAt` and this Worker. */
const FUTURE_SKEW_MS = 60 * 1000
/** Matches the nonce cookie's TTL — a stale signature is as useless as a reused nonce. */
const MAX_AGE_MS = 5 * 60 * 1000

export function isFreshIssuedAt(issuedAt: string, now = Date.now()): boolean {
  const issuedMs = Date.parse(issuedAt)
  if (Number.isNaN(issuedMs)) return false

  const age = now - issuedMs
  return age >= -FUTURE_SKEW_MS && age <= MAX_AGE_MS
}

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/** Decodes a base58 string (a Solana address, unchecksummed) to raw bytes. Throws on any non-alphabet character. */
function base58Decode(input: string): Uint8Array<ArrayBuffer> {
  let value = 0n
  for (const char of input) {
    const digit = BASE58_ALPHABET.indexOf(char)
    if (digit === -1) throw new Error('invalid base58 character')
    value = value * 58n + BigInt(digit)
  }

  const bytes: number[] = []
  while (value > 0n) {
    bytes.unshift(Number(value % 256n))
    value /= 256n
  }

  // Each leading '1' encodes a leading zero byte that the numeric conversion
  // above drops, since it contributes nothing to `value`.
  for (const char of input) {
    if (char !== '1') break
    bytes.unshift(0)
  }

  return new Uint8Array(bytes)
}

function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/**
 * Verifies an Ed25519 signature over `message` was produced by `address`'s
 * private key. `signature` is base64 (what a browser naturally produces from
 * the `Uint8Array` a wallet's `signMessage` returns). Never throws — malformed
 * base58/base64, a wrong-length key or signature, and a bad signature all
 * just return `false`.
 */
export async function verifySiwsSignature({
  message,
  signature,
  address,
}: {
  message: string
  signature: string
  address: string
}): Promise<boolean> {
  let addressBytes: Uint8Array<ArrayBuffer>
  try {
    addressBytes = base58Decode(address)
  } catch {
    return false
  }
  if (addressBytes.length !== 32) return false

  let signatureBytes: Uint8Array<ArrayBuffer>
  try {
    signatureBytes = decodeBase64(signature)
  } catch {
    return false
  }
  if (signatureBytes.length !== 64) return false

  let key: CryptoKey
  try {
    key = await crypto.subtle.importKey('raw', addressBytes, 'Ed25519', false, ['verify'])
  } catch {
    return false
  }

  try {
    return await crypto.subtle.verify('Ed25519', key, signatureBytes, new TextEncoder().encode(message))
  } catch {
    return false
  }
}
