/**
 * F-133: address screening at the payment boundary.
 *
 * This is a DENYLIST check, not KYC. It answers one question -- "is this wallet
 * on a list we are not allowed to transact with?" -- and stores nothing about
 * the person behind it. No identity, no documents, no date of birth.
 *
 * ## The provider decision
 *
 * No commercial screening provider is contracted in this deployment: they are
 * per-seat or per-call services with an API key, and adding one is an
 * operational purchase, not a code change. What ships instead is the seam plus
 * a local `sanctions_list` table, so the day a provider exists it replaces the
 * lookup in `screenAddress`, not the call sites.
 *
 * The list is maintained by an operator (docs/trust-and-safety.md has the
 * step), sourced from public designations -- OFAC's SDN list publishes digital
 * currency addresses, as do the EU and UK consolidated lists. It is deliberately
 * empty in the repository: designations change, and a stale committed copy is
 * worse than an empty one that is documented.
 *
 * ## Fail closed
 *
 * If the list cannot be read, the payment is REFUSED. The trade is explicit:
 * a D1 blip blocks one mint that can be retried in a minute, while paying a
 * sanctioned address is a legal exposure that cannot be undone. Screening is
 * the one place in this codebase where fail-open (the rate limiter's choice)
 * is the wrong answer, and the difference is what a failure costs.
 *
 * ## What this cannot do
 *
 * The donation transfer is signed by the user's own wallet in the browser. The
 * Worker never holds the funds, so this refuses to *record and verify* a mint
 * for a listed wallet; it cannot stop the transfer itself. It is a control at
 * our boundary, not a chain-level block, and the docs say exactly that.
 */

import { FieldReader, type Validated } from '../validation/field'

/** Solana addresses are base58: 32-44 characters, no 0/O/I/l. */
export const SANCTIONS_MAX_ADDRESS_LENGTH = 64

export const MAX_SANCTIONS_SOURCE_LENGTH = 100
export const MAX_SANCTIONS_REASON_LENGTH = 500

export type SanctionsEntryInput = {
  address: string
  source: string
  reason: string | null
}

/** `{ address, source, reason? }` for an admin adding or updating an entry. */
export function parseSanctionsEntry(body: unknown): Validated<SanctionsEntryInput> {
  const reader = new FieldReader(body)
  const address = reader.text('address', SANCTIONS_MAX_ADDRESS_LENGTH)
  const source = reader.text('source', MAX_SANCTIONS_SOURCE_LENGTH)
  const reason = reader.nullableText('reason', MAX_SANCTIONS_REASON_LENGTH)

  const errors = [...reader.errors]
  if (address === undefined && !reader.has('address')) {
    errors.push({ field: 'address', reason: 'REQUIRED' })
  } else if (address !== undefined && !isPlausibleSanctionsAddress(address)) {
    errors.push({ field: 'address', reason: 'INVALID' })
  }
  if (source === undefined && !reader.has('source')) {
    errors.push({ field: 'source', reason: 'REQUIRED' })
  }

  if (errors.length > 0 || address === undefined || source === undefined) {
    return { ok: false, errors }
  }

  return {
    ok: true,
    value: { address: normalizeSanctionsAddress(address), source, reason: reason ?? null },
  }
}

/**
 * Trim only. Base58 is case-sensitive, so lowercasing would silently stop
 * matching -- the one normalisation that must not happen here.
 */
export function normalizeSanctionsAddress(raw: string): string {
  return raw.trim()
}

/**
 * Shape check for an address an admin is adding or a wallet is presenting.
 * Deliberately loose about length: a provider list may include non-Solana
 * addresses (an EVM address is hex), and rejecting those would make the local
 * list unable to hold what a real list contains.
 */
export function isPlausibleSanctionsAddress(raw: string): boolean {
  const value = normalizeSanctionsAddress(raw)
  if (value.length < 8 || value.length > SANCTIONS_MAX_ADDRESS_LENGTH) return false
  return /^[A-Za-z0-9]+$/.test(value)
}

export type SanctionsVerdict =
  | { allowed: true }
  | {
      allowed: false
      reason: 'LISTED' | 'UNAVAILABLE'
      /** Which list matched. `null` when the list could not be read. */
      source: string | null
    }

/**
 * The decision half, pure so the fail-closed rule is pinned by a test rather
 * than by the shape of an `await`.
 */
export function decideSanctions(
  lookup: { matched: false } | { matched: true; source: string } | { error: true },
): SanctionsVerdict {
  if ('error' in lookup) return { allowed: false, reason: 'UNAVAILABLE', source: null }
  if (lookup.matched) return { allowed: false, reason: 'LISTED', source: lookup.source }
  return { allowed: true }
}
