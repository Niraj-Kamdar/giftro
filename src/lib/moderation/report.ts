/**
 * What a report is, as a pure function.
 *
 * Kept out of the API handler for the same reason every other `validation/`
 * module is: the enum, the caps and the error shape are the contract the form
 * and the endpoint share, and testing them needs no database.
 */

import { FieldReader, type FieldError, type Validated } from '../validation/field'
import { HANDLE_MAX_LENGTH } from '../validation/handle'

/**
 * The reasons an admin can act on. A closed set, because "other" free text is
 * not a queue you can triage: every report has to land in one bucket, and the
 * note carries the detail.
 */
export const REPORT_REASONS = [
  'SPAM',
  'IMPERSONATION',
  'HARASSMENT',
  'ABUSE',
  'INAPPROPRIATE',
  'OTHER',
] as const

export type ReportReason = (typeof REPORT_REASONS)[number]

/** What a person reads in the dropdown. The enum is what is stored. */
export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  SPAM: 'Spam or a fake profile',
  IMPERSONATION: 'Impersonating someone',
  HARASSMENT: 'Harassment or threats',
  ABUSE: 'Abuse or hate',
  // F-134: the content rules are public, so the label names them rather than
  // saying "inappropriate", which tells a reporter nothing about the line.
  INAPPROPRIATE: 'Sexual content, or someone under 13',
  OTHER: 'Something else',
}

export const REPORT_STATUSES = ['OPEN', 'RESOLVED', 'DISMISSED'] as const
export type ReportStatus = (typeof REPORT_STATUSES)[number]

/**
 * Long enough for a detailed account, short enough that the queue stays
 * readable and a report cannot be used as a storage service.
 */
export const MAX_REPORT_NOTE_LENGTH = 1000

/**
 * Evidence is links, not uploads: a report is triaged by a person following a
 * URL, and storing bytes would make the queue a hosting service. The cap is
 * per report, enforced on both the public create and the admin append.
 */
export const MAX_EVIDENCE_LINKS = 5
export const MAX_EVIDENCE_URL_LENGTH = 300

/**
 * An evidence link must be an absolute http(s) URL. Anything else is refused
 * rather than stored: `javascript:` in an admin-rendered anchor is an XSS
 * vector, and a relative path is meaningless outside the page it came from.
 */
export function parseEvidenceUrl(raw: string): string | null {
  const value = raw.trim()
  if (value.length === 0 || value.length > MAX_EVIDENCE_URL_LENGTH) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.toString()
  } catch {
    return null
  }
}

export type ReportCreate = {
  /** As typed. The handler normalises it before the lookup. */
  handle: string
  reason: ReportReason
  note: string | null
  /** Absolute http(s) links, already validated and capped. */
  evidence: string[]
}

/**
 * `{ handle, reason, note? }`. The handle is only checked for shape here --
 * whether it names a profile is the handler's question, because that is a
 * database read and an unknown handle is a 404, not a validation error.
 */
export function parseReportCreate(body: unknown): Validated<ReportCreate> {
  const reader = new FieldReader(body)
  const handle = reader.text('handle', HANDLE_MAX_LENGTH)
  const reason = reader.enum('reason', REPORT_REASONS)
  const note = reader.nullableText('note', MAX_REPORT_NOTE_LENGTH)
  const rawEvidence =
    reader.stringArray('evidence', MAX_EVIDENCE_LINKS, MAX_EVIDENCE_URL_LENGTH) ?? []

  const errors: FieldError[] = [...reader.errors]
  if (handle === undefined && !reader.has('handle')) {
    errors.push({ field: 'handle', reason: 'REQUIRED' })
  }
  if (reason === undefined && !reader.has('reason')) {
    errors.push({ field: 'reason', reason: 'REQUIRED' })
  }

  const evidence: string[] = []
  for (const entry of rawEvidence) {
    const url = parseEvidenceUrl(entry)
    if (!url) {
      errors.push({ field: 'evidence', reason: 'UNSUPPORTED_SCHEME' })
      break
    }
    evidence.push(url)
  }

  if (errors.length > 0 || handle === undefined || reason === undefined) {
    return { ok: false, errors }
  }

  return { ok: true, value: { handle, reason, note: note ?? null, evidence } }
}

/** `{ url }` for an admin appending one link to a report already in the queue. */
export function parseReportEvidence(body: unknown): Validated<{ url: string }> {
  const reader = new FieldReader(body)
  const raw = reader.text('url', MAX_EVIDENCE_URL_LENGTH)

  const errors: FieldError[] = [...reader.errors]
  if (raw === undefined && !reader.has('url')) {
    errors.push({ field: 'url', reason: 'REQUIRED' })
  }

  const url = raw === undefined ? null : parseEvidenceUrl(raw)
  if (raw !== undefined && url === null) {
    errors.push({ field: 'url', reason: 'UNSUPPORTED_SCHEME' })
  }

  if (errors.length > 0 || url === null) return { ok: false, errors }
  return { ok: true, value: { url } }
}

/** How an admin disposes of a report. `DISMISS` means "no action needed". */
export const REPORT_DECISIONS = ['RESOLVE', 'DISMISS'] as const
export type ReportDecision = (typeof REPORT_DECISIONS)[number]

/**
 * F-130: what an impersonation report can end in, which is more than resolve
 * or dismiss. A plain report is a binary ("was this against the rules?"); an
 * impersonation needs an answer about two profiles, so the outcome says which
 * one was believed and what happened next.
 *
 * `RENAME` is the only one that writes to a profile: it reclaims the handle
 * from the impostor (see `reclaim.ts`). `VERIFY_REAL` deliberately does NOT set
 * `profile.verified` -- that mark means an org was reviewed, and reusing it for
 * "the reporter is the real person" would make one column mean two things.
 */
export const IMPERSONATION_OUTCOMES = [
  'DISMISS',
  'REQUEST_CHANGE',
  'RENAME',
  'VERIFY_REAL',
] as const
export type ImpersonationOutcome = (typeof IMPERSONATION_OUTCOMES)[number]

export const IMPERSONATION_OUTCOME_LABELS: Record<ImpersonationOutcome, string> = {
  DISMISS: 'Dismiss: no impersonation',
  REQUEST_CHANGE: 'Ask them to change it',
  RENAME: 'Rename the impostor',
  VERIFY_REAL: 'Verify the real one',
}

/** The report status each outcome leaves behind. */
export const IMPERSONATION_OUTCOME_STATUS: Record<
  ImpersonationOutcome,
  Exclude<ReportStatus, 'OPEN'>
> = {
  DISMISS: 'DISMISSED',
  REQUEST_CHANGE: 'RESOLVED',
  RENAME: 'RESOLVED',
  VERIFY_REAL: 'RESOLVED',
}

export const MAX_RESOLUTION_LENGTH = 500

export type ReportDecisionInput = {
  decision: ReportDecision
  /** What the admin concluded, kept on the report for the next reader. */
  resolution: string | null
  /** Only meaningful on an IMPERSONATION report; the handler enforces that. */
  outcome: ImpersonationOutcome | null
}

export function parseReportDecision(body: unknown): Validated<ReportDecisionInput> {
  const reader = new FieldReader(body)
  const decision = reader.enum('decision', REPORT_DECISIONS)
  const resolution = reader.nullableText('resolution', MAX_RESOLUTION_LENGTH)
  const outcome = reader.enum('outcome', IMPERSONATION_OUTCOMES)

  const errors: FieldError[] = [...reader.errors]
  if (decision === undefined && !reader.has('decision')) {
    errors.push({ field: 'decision', reason: 'REQUIRED' })
  }

  if (errors.length > 0 || decision === undefined) return { ok: false, errors }
  return { ok: true, value: { decision, resolution: resolution ?? null, outcome: outcome ?? null } }
}
