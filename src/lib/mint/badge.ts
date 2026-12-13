/**
 * The badge-specific parts of minting, kept pure so both sides of the wire can
 * share them without dragging a Solana client anywhere.
 *
 * A badge asset differs from a profile asset in exactly one way that matters:
 * its owner is somebody other than the signer. The org pays, the recipient
 * owns. That is why the name is capped here rather than at the call site --
 * Metaplex Core stores the name in a fixed 32-byte field, and a truncated write
 * is the chain's decision, not ours to discover mid-transaction.
 */

import { isLikelyAddress } from './config'

/** Core's name field is 32 bytes. Multi-byte characters must not be split. */
export const MAX_ASSET_NAME_BYTES = 32

/**
 * A template name shortened to what Core will store, on a character boundary.
 * `TextEncoder` is what makes this a byte count rather than a guess: "DÉVCON"
 * is six characters and seven bytes.
 */
export function badgeAssetName(name: string, maxBytes = MAX_ASSET_NAME_BYTES): string {
  const trimmed = name.trim()
  if (trimmed.length === 0) return 'Giftro badge'

  const encoder = new TextEncoder()
  if (encoder.encode(trimmed).length <= maxBytes) return trimmed

  let out = ''
  let used = 0
  // Iterating code points, not UTF-16 units: an emoji is two units and four
  // bytes, and slicing it in half produces a replacement character on-chain.
  for (const character of trimmed) {
    const cost = encoder.encode(character).length
    if (used + cost > maxBytes) break
    out += character
    used += cost
  }
  return out.length > 0 ? out : 'Giftro badge'
}

export type BadgeMintClaim = { asset: string; signature: string }

export type BadgeMintClaimResult =
  | { ok: true; value: BadgeMintClaim }
  | { ok: false; message: string }

/**
 * The POST body for recording a badge mint. Hand-rolled for the same reason
 * `parseMintBody` is: these are not user-facing fields, so a bad value is a
 * broken client rather than a typo worth a per-field message.
 */
export function parseBadgeMintClaim(body: unknown): BadgeMintClaimResult {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, message: 'Body must be an object.' }
  }

  const raw = body as Record<string, unknown>
  if (typeof raw.asset !== 'string' || !isLikelyAddress(raw.asset)) {
    return { ok: false, message: '`asset` must be a base58 address.' }
  }
  // A signature is base58 of 64 bytes -- longer than an address, same alphabet.
  if (typeof raw.signature !== 'string' || raw.signature.length < 64 || raw.signature.length > 96) {
    return { ok: false, message: '`signature` must be a transaction signature.' }
  }

  return { ok: true, value: { asset: raw.asset, signature: raw.signature } }
}

/**
 * Wallet errors are class names and RPC dumps, not sentences. Rejections and
 * expiry are the two common ones, and both mean "nothing was charged", which
 * is the only thing the person signing actually needs to know.
 */
export function badgeMintErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)

  if (/user rejected|rejected the request|declined|denied/i.test(message)) {
    return 'You cancelled the transaction. Nothing was charged.'
  }
  if (/insufficient|not enough|0x1\b/i.test(message)) {
    return 'Not enough SOL in the org wallet to cover the asset rent and fee.'
  }
  if (/blockhash|expired|timed out|timeout/i.test(message)) {
    return 'The transaction expired before it confirmed. Nothing was charged — try again.'
  }
  return message || 'The badge mint failed. Nothing was charged.'
}
