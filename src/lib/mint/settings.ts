/**
 * F-100 and F-098: the mint settings an operator can change without a deploy.
 *
 * Two things live here, and they share a table because they share a failure
 * mode: a value written by hand (or by an older build) that the current code
 * cannot understand must degrade to a safe default, never throw inside a
 * quote. So every read goes through the same parser the admin write does, and
 * an unparseable row is treated exactly like a missing one.
 *
 * `mint_setting` is key/value JSON rather than a column per setting, matching
 * `feature_flag`: adding a setting is a code change that knows its name, not a
 * migration. The defaults are in code, so an empty table is a working
 * deployment with the tiers this project shipped with.
 */

import { DONATION_TIERS, MAX_DONATION_CENTS, type DonationTier, formatUsd } from './donation'

export const DONATION_TIERS_KEY = 'donation_tiers'
export const ON_RAMP_KEY = 'onramp'

/**
 * Six is a UI limit, not a technical one: the picker is a dialog, and a list
 * longer than this stops being a choice and becomes a menu.
 */
export const MAX_DONATION_TIERS = 6
export const MAX_TIER_BLURB_LENGTH = 80

export type FieldProblem = { field: string; reason: string }

export type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: FieldProblem[] }

/** What an admin sends: the amount and the pitch. The label is derived. */
export type DonationTierInput = { cents: number; blurb?: string }

/**
 * Validates a tier list and fills in the label from the amount.
 *
 * The label is derived rather than accepted, so "$5" can never disagree with
 * `500`. Strictly ascending matters for more than looks: the picker renders
 * them in order and the first is the default, so a list that is not sorted
 * would make the cheapest tier silently not the one people see first.
 */
export function parseDonationTierInput(input: unknown): ParseResult<DonationTier[]> {
  if (!Array.isArray(input) || input.length === 0) {
    return { ok: false, errors: [{ field: 'tiers', reason: 'REQUIRED' }] }
  }
  if (input.length > MAX_DONATION_TIERS) {
    return { ok: false, errors: [{ field: 'tiers', reason: 'TOO_MANY' }] }
  }

  const errors: FieldProblem[] = []
  const tiers: DonationTier[] = []

  input.forEach((entry, index) => {
    const field = `tiers[${index}]`
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      errors.push({ field, reason: 'EXPECTED_OBJECT' })
      return
    }

    const raw = entry as Record<string, unknown>
    if (
      typeof raw.cents !== 'number' ||
      !Number.isInteger(raw.cents) ||
      raw.cents <= 0 ||
      raw.cents > MAX_DONATION_CENTS
    ) {
      errors.push({ field: `${field}.cents`, reason: 'NOT_ALLOWED' })
      return
    }

    const blurb = raw.blurb === undefined ? '' : raw.blurb
    if (typeof blurb !== 'string' || blurb.trim().length > MAX_TIER_BLURB_LENGTH) {
      errors.push({ field: `${field}.blurb`, reason: 'TOO_LONG' })
      return
    }

    if (tiers.some((tier) => tier.cents === raw.cents)) {
      errors.push({ field: `${field}.cents`, reason: 'DUPLICATE' })
      return
    }
    const previous = tiers[tiers.length - 1]
    if (previous && raw.cents <= previous.cents) {
      errors.push({ field: `${field}.cents`, reason: 'NOT_ASCENDING' })
      return
    }

    tiers.push({ cents: raw.cents, label: formatUsd(raw.cents), blurb: blurb.trim() })
  })

  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: tiers }
}

/** The default list, so a deployment that has never been configured still quotes. */
export function defaultDonationTiers(): readonly DonationTier[] {
  return DONATION_TIERS
}

/**
 * F-098's seam: a card on-ramp is an external checkout URL, nothing more.
 *
 * Giftro never sees a card, never holds a payment intent and never fakes a
 * payment. When a provider is configured the dialog links out to it; when none
 * is, the dialog says so and the donation stays a wallet transfer. The URL is
 * validated as https here because it is rendered as an href, and a stored
 * `javascript:` value would be a stored XSS in an admin-writeable row.
 */
export type OnRampConfig = { provider: string; url: string }

const MAX_PROVIDER_LENGTH = 40

export function parseOnRamp(input: unknown): ParseResult<OnRampConfig | null> {
  if (input === null || input === undefined) return { ok: true, value: null }
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: [{ field: 'onramp', reason: 'EXPECTED_OBJECT' }] }
  }

  const raw = input as Record<string, unknown>
  const provider = typeof raw.provider === 'string' ? raw.provider.trim() : ''
  const url = typeof raw.url === 'string' ? raw.url.trim() : ''

  if (provider.length === 0 || provider.length > MAX_PROVIDER_LENGTH) {
    return { ok: false, errors: [{ field: 'onramp.provider', reason: 'REQUIRED' }] }
  }

  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { ok: false, errors: [{ field: 'onramp.url', reason: 'NOT_A_URL' }] }
  }
  // https only: a card checkout over http is not a checkout.
  if (parsed.protocol !== 'https:') {
    return { ok: false, errors: [{ field: 'onramp.url', reason: 'NOT_ALLOWED' }] }
  }

  return { ok: true, value: { provider, url: parsed.toString() } }
}

/**
 * Where the CARD button goes, or `null` when nothing is configured.
 *
 * A `{wallet}` placeholder in the stored URL is replaced when the wallet is
 * known, which is how a provider that supports prefilled addresses is wired
 * without Giftro ever handling the address itself. Providers that do not use
 * it simply ignore nothing -- the template is the operator's choice.
 */
export function onRampUrl(config: OnRampConfig | null, wallet: string | null): string | null {
  if (!config) return null
  if (!wallet || !config.url.includes('{wallet}')) return config.url
  return config.url.replaceAll('{wallet}', encodeURIComponent(wallet))
}

export type MintSettings = {
  tiers: readonly DonationTier[]
  onRamp: OnRampConfig | null
}

/** What a deployment with no rows (or unreadable ones) behaves as. */
export const DEFAULT_MINT_SETTINGS: MintSettings = {
  tiers: DONATION_TIERS,
  onRamp: null,
}

/**
 * One query for both keys. A missing row, invalid JSON, or a value the parser
 * rejects all fall back to the default -- the same per-key independence a
 * feature flag has, and for the same reason: one bad setting must not take
 * the others with it.
 */
export async function readMintSettings(db: D1Database): Promise<MintSettings> {
  const { results } = await db
    .prepare('SELECT key, value FROM mint_setting WHERE key IN (?, ?)')
    .bind(DONATION_TIERS_KEY, ON_RAMP_KEY)
    .all<{ key: string; value: string }>()

  const stored = new Map(results.map((row) => [row.key, row.value]))

  let tiers: readonly DonationTier[] = DEFAULT_MINT_SETTINGS.tiers
  const rawTiers = stored.get(DONATION_TIERS_KEY)
  if (rawTiers !== undefined) {
    try {
      const parsed = parseDonationTierInput(JSON.parse(rawTiers))
      if (parsed.ok) tiers = parsed.value
    } catch {
      // Hand-edited into invalid JSON: the default is the safe reading.
    }
  }

  let onRamp = DEFAULT_MINT_SETTINGS.onRamp
  const rawOnRamp = stored.get(ON_RAMP_KEY)
  if (rawOnRamp !== undefined) {
    try {
      const parsed = parseOnRamp(JSON.parse(rawOnRamp))
      if (parsed.ok) onRamp = parsed.value
    } catch {
      // Same as above.
    }
  }

  return { tiers, onRamp }
}

/** Admin write. The caller has already validated; this only stores. */
export async function writeMintSetting(
  db: D1Database,
  key: string,
  value: unknown,
  now = new Date().toISOString(),
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO mint_setting (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(key, JSON.stringify(value), now)
    .run()
}

/**
 * For the quote path, where a settings read failing must not take minting
 * with it: the defaults are a working menu, so an unreadable table degrades to
 * exactly what an unconfigured deployment serves.
 */
export async function readMintSettingsSafely(db: D1Database): Promise<MintSettings> {
  try {
    return await readMintSettings(db)
  } catch (error) {
    console.warn('[mint] could not read settings, using defaults', error)
    return DEFAULT_MINT_SETTINGS
  }
}
