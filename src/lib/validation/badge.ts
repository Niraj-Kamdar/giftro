/**
 * Badge rules.
 *
 * Everything here is pure: no D1, no React, no crypto. The API parses a body
 * with these, the org console previews a CSV with the same parser, and the Aura
 * maths is read by the sheet without either of them.
 *
 * The one rule worth stating up front is that Aura is DERIVED, never stored.
 * `badgeAura` is the only definition of what a badge is worth, so a stored
 * copy cannot drift from it, and a badge that is revoked simply stops being
 * counted because nothing counts it.
 */

import { cleanText } from './text'
import { FieldReader, type FieldError, type Validated } from './field'
import { validateHandle } from './handle'

/* ── Kinds and Aura ─────────────────────────────────────────────────────── */

export const BADGE_KINDS = ['AWARD', 'MEMBERSHIP', 'ATTENDANCE'] as const
export type BadgeKind = (typeof BADGE_KINDS)[number]

/**
 * What each kind contributes to Aura. Flat and legible, like quest XP: an
 * award is worth more than a membership, which is worth more than showing up.
 * The numbers live here rather than in a column because Aura is computed at
 * read time from what exists, never snapshotted.
 */
export const BADGE_AURA: Record<BadgeKind, number> = {
  AWARD: 500,
  MEMBERSHIP: 250,
  ATTENDANCE: 100,
}

export function badgeAura(kind: BadgeKind): number {
  return BADGE_AURA[kind]
}

/** The badge half of a profile's Aura. Sum of the kinds it actually holds. */
export function badgeAuraTotal(badges: readonly { kind: BadgeKind }[]): number {
  return badges.reduce((sum, badge) => sum + badgeAura(badge.kind), 0)
}

/* ── Limits ────────────────────────────────────────────────────────────── */

export const MAX_BADGE_NAME = 80
export const MAX_BADGE_DESCRIPTION = 280
export const MAX_BADGE_NOTE = 280
export const MAX_BATCH_ROWS = 200

/* ── Templates ─────────────────────────────────────────────────────────── */

export type BadgeTemplateCreate = {
  kind: BadgeKind
  name: string
  description: string | null
}

export function parseBadgeTemplateCreate(body: unknown): Validated<BadgeTemplateCreate> {
  const reader = new FieldReader(body)
  const kind = reader.enum('kind', BADGE_KINDS)
  const name = reader.text('name', MAX_BADGE_NAME)
  const description = reader.nullableText('description', MAX_BADGE_DESCRIPTION)

  const errors: FieldError[] = [...reader.errors]
  if (kind === undefined && !reader.has('kind')) errors.push({ field: 'kind', reason: 'REQUIRED' })
  if (name === undefined && !reader.has('name')) errors.push({ field: 'name', reason: 'REQUIRED' })

  if (errors.length > 0 || kind === undefined || name === undefined) {
    return { ok: false, errors }
  }

  return { ok: true, value: { kind, name, description: description ?? null } }
}

/* ── Recipients ────────────────────────────────────────────────────────── */

/** Solana addresses are base58: no 0, O, I or l, 32–44 characters. */
const WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

export function isWalletAddress(value: string): boolean {
  return WALLET.test(value)
}

export type BadgeRecipient =
  | { kind: 'HANDLE'; handle: string }
  | { kind: 'WALLET'; wallet: string }

export type RecipientResult =
  | { ok: true; recipient: BadgeRecipient }
  | { ok: false; reason: string }

/**
 * One string, two kinds of recipient.
 *
 * Base58 and a handle can look alike, so the rule is explicit: `@name` is
 * always a handle, `wallet:` / `handle:` force either, and otherwise
 * something shaped exactly like a Solana address is a wallet and everything
 * else is a handle. A 32-character all-base58 handle would be misread as a
 * wallet; `@` is how you say what you mean.
 */
export function parseBadgeRecipient(raw: string): RecipientResult {
  const value = cleanText(raw)
  if (value.length === 0) return { ok: false, reason: 'REQUIRED' }

  const forced = /^(wallet|handle):(.*)$/i.exec(value)
  if (forced) {
    const rest = forced[2].trim()
    if (rest.length === 0) return { ok: false, reason: 'REQUIRED' }
    return forced[1].toLowerCase() === 'wallet'
      ? walletRecipient(rest)
      : handleRecipient(rest)
  }

  if (value.startsWith('@')) return handleRecipient(value.slice(1))
  if (isWalletAddress(value)) return { ok: true, recipient: { kind: 'WALLET', wallet: value } }
  return handleRecipient(value)
}

function handleRecipient(raw: string): RecipientResult {
  const result = validateHandle(raw)
  return result.ok
    ? { ok: true, recipient: { kind: 'HANDLE', handle: result.handle } }
    : { ok: false, reason: result.reason }
}

function walletRecipient(raw: string): RecipientResult {
  return isWalletAddress(raw)
    ? { ok: true, recipient: { kind: 'WALLET', wallet: raw } }
    : { ok: false, reason: 'INVALID_WALLET' }
}

/** Identity of a recipient for de-duplicating a pasted list. */
export function badgeRecipientKey(recipient: BadgeRecipient): string {
  return recipient.kind === 'HANDLE' ? `HANDLE:${recipient.handle}` : `WALLET:${recipient.wallet}`
}

export type BadgeIssue = {
  templateId: string
  recipient: BadgeRecipient
  note: string | null
}

export function parseBadgeIssue(body: unknown): Validated<BadgeIssue> {
  const reader = new FieldReader(body)
  const templateId = reader.text('templateId', 64)
  const raw = reader.text('recipient', 64)
  const note = reader.nullableText('note', MAX_BADGE_NOTE)

  const errors: FieldError[] = [...reader.errors]
  let recipient: BadgeRecipient | undefined

  if (templateId === undefined && !reader.has('templateId')) {
    errors.push({ field: 'templateId', reason: 'REQUIRED' })
  }
  if (raw === undefined) {
    if (!reader.has('recipient')) errors.push({ field: 'recipient', reason: 'REQUIRED' })
  } else {
    const parsed = parseBadgeRecipient(raw)
    if (parsed.ok) recipient = parsed.recipient
    else errors.push({ field: 'recipient', reason: parsed.reason })
  }

  if (errors.length > 0 || templateId === undefined || recipient === undefined) {
    return { ok: false, errors }
  }
  return { ok: true, value: { templateId, recipient, note: note ?? null } }
}

/* ── Batch CSV ─────────────────────────────────────────────────────────── */

export type BadgeBatchRow = {
  /** 1-based line in the pasted text, so a failure points at something. */
  line: number
  recipient: BadgeRecipient
  note: string | null
}

export type BadgeBatchParse = {
  rows: BadgeBatchRow[]
  errors: FieldError[]
}

const HEADER_CELLS = new Set(['recipient', 'handle', 'wallet', 'address'])

function csvCell(cell: string): string {
  const trimmed = cell.trim()
  const quoted = /^"(.*)"$/.exec(trimmed)
  return cleanText(quoted ? quoted[1].replace(/""/g, '"') : trimmed)
}

/**
 * `recipient[,note]` per line. Blank lines and `#` comments are skipped, a
 * first line that is a header is skipped, and the note may contain commas.
 *
 * Errors are collected rather than thrown: one bad line in a 40-person
 * attendance list should not throw away the other 39. The caller decides
 * whether a partial result is worth issuing.
 */
export function parseBadgeBatchCsv(raw: string): BadgeBatchParse {
  const rows: BadgeBatchRow[] = []
  const errors: FieldError[] = []
  const seen = new Set<string>()
  let sawContent = false
  let dataRows = 0
  let overLimit = false

  const lines = raw.split(/\r?\n/)

  lines.forEach((line, index) => {
    const lineNo = index + 1
    const trimmed = line.trim()
    if (trimmed.length === 0 || trimmed.startsWith('#')) return

    const firstCell = csvCell(trimmed.split(',')[0] ?? '')
    if (!sawContent) {
      sawContent = true
      if (HEADER_CELLS.has(firstCell.toLowerCase())) return
    }

    // Counted before validation: the cap is on the paste, not on how many of
    // its lines happened to be good.
    dataRows += 1
    if (dataRows > MAX_BATCH_ROWS) {
      if (!overLimit) {
        overLimit = true
        errors.push({ field: 'csv', reason: 'TOO_MANY_ROWS' })
      }
      return
    }

    const cells = trimmed.split(',')
    const recipientCell = csvCell(cells[0] ?? '')
    const note = csvCell(cells.slice(1).join(','))

    const parsed = parseBadgeRecipient(recipientCell)
    if (!parsed.ok) {
      errors.push({ field: `csv[${lineNo}]`, reason: parsed.reason })
      return
    }

    if (note.length > MAX_BADGE_NOTE) {
      errors.push({ field: `csv[${lineNo}].note`, reason: 'TOO_LONG' })
      return
    }

    const key = badgeRecipientKey(parsed.recipient)
    if (seen.has(key)) {
      errors.push({ field: `csv[${lineNo}]`, reason: 'DUPLICATE' })
      return
    }
    seen.add(key)

    rows.push({ line: lineNo, recipient: parsed.recipient, note: note.length > 0 ? note : null })
  })

  return { rows, errors }
}

export type BadgeBatchRequest = {
  templateId: string
  rows: BadgeBatchRow[]
  /** Per-line problems. The rows that parsed are still worth issuing. */
  errors: FieldError[]
}

/**
 * The batch endpoint's body: one template, one pasted block.
 *
 * `csv` is read as a raw string on purpose -- `FieldReader.text` folds
 * whitespace, which would flatten the line breaks the format is made of.
 */
export function parseBadgeBatchRequest(body: unknown): Validated<BadgeBatchRequest> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, errors: [{ field: '_body', reason: 'EXPECTED_OBJECT' }] }
  }

  const record = body as Record<string, unknown>
  const errors: FieldError[] = []

  const templateId = typeof record.templateId === 'string' ? cleanText(record.templateId) : ''
  if (templateId.length === 0) {
    errors.push({ field: 'templateId', reason: record.templateId === undefined ? 'REQUIRED' : 'EMPTY' })
  }

  const csv = record.csv
  if (typeof csv !== 'string') {
    errors.push({ field: 'csv', reason: csv === undefined ? 'REQUIRED' : 'EXPECTED_STRING' })
    return { ok: false, errors }
  }

  const parsed = parseBadgeBatchCsv(csv)
  if (errors.length > 0) return { ok: false, errors }

  if (parsed.rows.length === 0) {
    return {
      ok: false,
      errors: [
        ...parsed.errors,
        ...(parsed.errors.length === 0 ? [{ field: 'csv', reason: 'EMPTY' }] : []),
      ],
    }
  }

  return { ok: true, value: { templateId, rows: parsed.rows, errors: parsed.errors } }
}

/* ── Claim codes ───────────────────────────────────────────────────────── */

/**
 * No 0/O, 1/I/L: a code gets read aloud, typed from a screenshot and printed
 * on a sticker, and those four are where that goes wrong.
 */
export const CLAIM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const CLAIM_CODE_LENGTH = 10

const CLAIM_CODE = new RegExp(`^[${CLAIM_CODE_ALPHABET}]{${CLAIM_CODE_LENGTH}}$`)

export function isValidClaimCode(value: string): boolean {
  return CLAIM_CODE.test(value.trim().toUpperCase())
}

/** `{ code }` from the claim-by-code form. Normalised to upper case. */
export function parseClaimCode(body: unknown): Validated<string> {
  const reader = new FieldReader(body)
  const raw = reader.text('code', 32)

  const errors: FieldError[] = [...reader.errors]
  if (raw === undefined) {
    if (!reader.has('code')) errors.push({ field: 'code', reason: 'REQUIRED' })
    return { ok: false, errors }
  }

  const code = raw.toUpperCase()
  if (!isValidClaimCode(code)) {
    return { ok: false, errors: [...errors, { field: 'code', reason: 'INVALID' }] }
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: code }
}

/* ── Org members ───────────────────────────────────────────────────────── */

export const ORG_ROLES = ['OWNER', 'ISSUER', 'VIEWER'] as const
export type OrgRole = (typeof ORG_ROLES)[number]

/** Roles an owner may hand out. OWNER is the profile's, not an invite. */
export const INVITABLE_ORG_ROLES = ['ISSUER', 'VIEWER'] as const
export type InvitableOrgRole = (typeof INVITABLE_ORG_ROLES)[number]

export type OrgMemberInvite = { wallet: string; role: InvitableOrgRole }

export function parseOrgMemberInvite(body: unknown): Validated<OrgMemberInvite> {
  const reader = new FieldReader(body)
  const rawWallet = reader.text('wallet', 44)
  const role = reader.enum('role', INVITABLE_ORG_ROLES)

  const errors: FieldError[] = [...reader.errors]
  if (rawWallet === undefined) {
    if (!reader.has('wallet')) errors.push({ field: 'wallet', reason: 'REQUIRED' })
  } else if (!isWalletAddress(rawWallet)) {
    errors.push({ field: 'wallet', reason: 'INVALID_WALLET' })
  }
  if (role === undefined && !reader.has('role')) errors.push({ field: 'role', reason: 'REQUIRED' })

  if (errors.length > 0 || rawWallet === undefined || role === undefined) {
    return { ok: false, errors }
  }

  return { ok: true, value: { wallet: rawWallet, role } }
}
