/**
 * The optional contact email.
 *
 * This is PII and is the one field on a giftro that is never public: it lives
 * in `account_email` (migration 0009), is read only by the authenticated
 * settings endpoint, and is deliberately absent from the public `Profile`
 * type and every public API. See `account.ts` for the half that touches D1.
 *
 * Validated as one practical address, not as RFC 5322. A quoted local part, a
 * display name (`Niraj <n@x.dev>`) or an IP-literal domain are all legal and
 * none of them is something somebody means to type into a contact field, so
 * they are refused rather than stored and later mishandled by whatever sends
 * the mail.
 */

import { cleanText } from '../validation/text'

/** The DNS limit on a whole address, which is the only length that matters. */
export const MAX_EMAIL_LENGTH = 254
const MAX_LOCAL_LENGTH = 64
const MAX_DOMAIN_LENGTH = 253

export type EmailRejection = 'REQUIRED' | 'TOO_LONG' | 'INVALID'
export type EmailResult =
  | { ok: true; email: string }
  | { ok: false; reason: EmailRejection }

/**
 * Trimmed and lower-cased. The domain is case-insensitive by definition and
 * the local part in practice; folding the whole thing means `GM@x.dev` and
 * `gm@x.dev` cannot become two rows for one person.
 */
export function normalizeEmail(raw: string): string {
  return cleanText(raw).toLowerCase()
}

const LOCAL = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/
const LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/

export function validateEmail(raw: string): EmailResult {
  const email = normalizeEmail(raw)
  if (email.length === 0) return { ok: false, reason: 'REQUIRED' }
  if (email.length > MAX_EMAIL_LENGTH) return { ok: false, reason: 'TOO_LONG' }

  const at = email.indexOf('@')
  if (at <= 0 || at !== email.lastIndexOf('@')) return { ok: false, reason: 'INVALID' }

  const local = email.slice(0, at)
  const domain = email.slice(at + 1)

  if (local.length > MAX_LOCAL_LENGTH || domain.length === 0 || domain.length > MAX_DOMAIN_LENGTH) {
    return { ok: false, reason: 'INVALID' }
  }
  if (!LOCAL.test(local)) return { ok: false, reason: 'INVALID' }

  // A dot is required: `gm@localhost` is a valid hostname but not an address
  // anybody can receive mail at, and storing it would only fail later.
  const labels = domain.split('.')
  if (labels.length < 2) return { ok: false, reason: 'INVALID' }
  if (!labels.every((label) => label.length <= 63 && LABEL.test(label))) {
    return { ok: false, reason: 'INVALID' }
  }
  if (!/^[a-z]{2,}$/.test(labels[labels.length - 1])) return { ok: false, reason: 'INVALID' }

  return { ok: true, email }
}
