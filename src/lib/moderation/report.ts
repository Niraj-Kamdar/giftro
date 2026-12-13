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
  ABUSE: 'Abuse',
  INAPPROPRIATE: 'Inappropriate content',
  OTHER: 'Something else',
}

export const REPORT_STATUSES = ['OPEN', 'RESOLVED', 'DISMISSED'] as const
export type ReportStatus = (typeof REPORT_STATUSES)[number]

/**
 * Long enough for a detailed account, short enough that the queue stays
 * readable and a report cannot be used as a storage service.
 */
export const MAX_REPORT_NOTE_LENGTH = 1000

export type ReportCreate = {
  /** As typed. The handler normalises it before the lookup. */
  handle: string
  reason: ReportReason
  note: string | null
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

  const errors: FieldError[] = [...reader.errors]
  if (handle === undefined && !reader.has('handle')) {
    errors.push({ field: 'handle', reason: 'REQUIRED' })
  }
  if (reason === undefined && !reader.has('reason')) {
    errors.push({ field: 'reason', reason: 'REQUIRED' })
  }

  if (errors.length > 0 || handle === undefined || reason === undefined) {
    return { ok: false, errors }
  }

  return { ok: true, value: { handle, reason, note: note ?? null } }
}

/** How an admin disposes of a report. `DISMISS` means "no action needed". */
export const REPORT_DECISIONS = ['RESOLVE', 'DISMISS'] as const
export type ReportDecision = (typeof REPORT_DECISIONS)[number]

export const MAX_RESOLUTION_LENGTH = 500

export type ReportDecisionInput = {
  decision: ReportDecision
  /** What the admin concluded, kept on the report for the next reader. */
  resolution: string | null
}

export function parseReportDecision(body: unknown): Validated<ReportDecisionInput> {
  const reader = new FieldReader(body)
  const decision = reader.enum('decision', REPORT_DECISIONS)
  const resolution = reader.nullableText('resolution', MAX_RESOLUTION_LENGTH)

  const errors: FieldError[] = [...reader.errors]
  if (decision === undefined && !reader.has('decision')) {
    errors.push({ field: 'decision', reason: 'REQUIRED' })
  }

  if (errors.length > 0 || decision === undefined) return { ok: false, errors }
  return { ok: true, value: { decision, resolution: resolution ?? null } }
}
