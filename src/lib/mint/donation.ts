/**
 * What a donation is allowed to be, in one place, because three surfaces need
 * to agree on it: the tier buttons, the API that records what was paid, and the
 * transaction builder that turns it into lamports.
 *
 * Everything here is in **cents**. Dollars are a display format, not a storage
 * one — `0.1 + 0.2` is the reason, and a donation flow is exactly the wrong
 * place to discover floating point. Cents are integers all the way to the D1
 * column, and only `formatUsd` ever produces a decimal point.
 */

export type DonationTier = {
  cents: number
  /** What the button says. */
  label: string
  /** The one-line case for this amount, shown under the tier. */
  blurb: string
}

/**
 * $1 first and selected by default. The ordering is the pitch: the cheapest
 * real option leads, so the default reads as "this is genuinely fine" rather
 * than as an upsell anchored off a larger number.
 */
export const DONATION_TIERS: readonly DonationTier[] = [
  { cents: 100, label: '$1', blurb: 'the default — covers a giftro' },
  { cents: 500, label: '$5', blurb: 'covers a few other people too' },
  { cents: 1000, label: '$10', blurb: 'genuinely helps' },
] as const

export const DEFAULT_DONATION_CENTS = 100

/** A custom amount has to beat the cheapest tier, or it is just the cheapest tier. */
export const MIN_CUSTOM_DONATION_CENTS = 101

/**
 * Nothing technical forces a ceiling — this is a guard against a typo becoming
 * an irreversible transfer. Someone who genuinely wants to send more than
 * $10,000 can say so, and I would rather hear from them than take it silently.
 */
export const MAX_DONATION_CENTS = 1_000_000

/** Minting with no donation is a supported outcome, not a declined one. */
export const NO_DONATION_CENTS = 0

export type DonationParseFailure =
  | 'NOT_A_NUMBER'
  | 'NEGATIVE'
  | 'TOO_SMALL'
  | 'TOO_LARGE'
  | 'FRACTIONAL_CENTS'

export type DonationParseResult =
  | { ok: true; cents: number }
  | { ok: false; reason: DonationParseFailure }

/**
 * Parses what someone typed into the custom field. Takes a *string* rather than
 * a number because that is what an `<input>` holds, and because the difference
 * between `''`, `'0'` and `'abc'` is lost the moment it becomes a number.
 *
 * Accepts a leading `$` and surrounding space, since people type currency the
 * way they write it.
 */
export function parseCustomDonation(input: string): DonationParseResult {
  const cleaned = input.trim().replace(/^\$/, '').replace(/,/g, '').trim()
  if (cleaned === '') return { ok: false, reason: 'NOT_A_NUMBER' }

  const dollars = Number(cleaned)
  if (!Number.isFinite(dollars)) return { ok: false, reason: 'NOT_A_NUMBER' }
  if (dollars < 0) return { ok: false, reason: 'NEGATIVE' }

  // `19.999` is not an amount of money. Rounding it silently would charge
  // someone a number they never typed, so it is a rejection.
  const cents = dollars * 100
  if (Math.abs(cents - Math.round(cents)) > 1e-6) {
    return { ok: false, reason: 'FRACTIONAL_CENTS' }
  }

  const rounded = Math.round(cents)
  if (rounded < MIN_CUSTOM_DONATION_CENTS) return { ok: false, reason: 'TOO_SMALL' }
  if (rounded > MAX_DONATION_CENTS) return { ok: false, reason: 'TOO_LARGE' }
  return { ok: true, cents: rounded }
}

/**
 * The server-side check on an amount that arrived over the wire. Deliberately
 * more permissive than `parseCustomDonation`: this accepts any tier amount, any
 * custom amount at or above the floor, and zero. It exists to stop a nonsense
 * value reaching the database, not to re-run the form's rules — the client may
 * legitimately send `0` (free mint) or `100` (a tier), neither of which the
 * custom-field parser would accept.
 */
export function isStorableDonation(cents: unknown): cents is number {
  return (
    typeof cents === 'number' &&
    Number.isInteger(cents) &&
    cents >= NO_DONATION_CENTS &&
    cents <= MAX_DONATION_CENTS
  )
}

/** `100` → `"$1"`, `150` → `"$1.50"`. Whole dollars lose the `.00`. */
export function formatUsd(cents: number): string {
  const dollars = cents / 100
  return dollars % 1 === 0 ? `$${dollars}` : `$${dollars.toFixed(2)}`
}
