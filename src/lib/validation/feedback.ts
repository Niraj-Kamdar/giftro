/**
 * What a feedback note may contain, F-144.
 *
 * The message is free text and keeps its line breaks -- unlike every other
 * field in the API, which `cleanText` folds onto one line, because a bug report
 * with steps is the normal shape here. It is still normalised and stripped of
 * control characters, and the cap is enforced on the cleaned value.
 *
 * `page` is the path the widget was on. It is checked to be a path rather than
 * a URL so nothing turns the inbox into a log of where people were referred
 * from, and it is capped like any other field.
 */

import { FieldReader, isRecord, type Validated } from './field'
import { normalizeHandle, validateHandle } from './handle'

export const FEEDBACK_MESSAGE_MAX = 2000
export const FEEDBACK_PAGE_MAX = 300

export type FeedbackInput = {
  message: string
  page: string
}

/** Newlines survive; C0 controls, except tab and newline, do not. */
export function cleanFeedbackMessage(value: string): string {
  return value
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
}

export function parseFeedbackBody(body: unknown): Validated<FeedbackInput> {
  const reader = new FieldReader(body)
  const record = isRecord(body) ? body : {}

  const page = reader.text('page', FEEDBACK_PAGE_MAX)
  if (page !== undefined && !page.startsWith('/')) {
    reader.errors.push({ field: 'page', reason: 'EXPECTED_PATH' })
  }
  if (!('page' in record)) reader.errors.push({ field: 'page', reason: 'REQUIRED' })

  const raw = record.message
  let message: string | undefined
  if (raw === undefined) {
    reader.errors.push({ field: 'message', reason: 'REQUIRED' })
  } else if (typeof raw !== 'string') {
    reader.errors.push({ field: 'message', reason: 'EXPECTED_STRING' })
  } else {
    message = cleanFeedbackMessage(raw)
    if (message.length === 0) reader.errors.push({ field: 'message', reason: 'EMPTY' })
    else if (message.length > FEEDBACK_MESSAGE_MAX) {
      reader.errors.push({ field: 'message', reason: 'TOO_LONG' })
    }
  }

  if (!reader.ok) return { ok: false, errors: reader.errors }
  return { ok: true, value: { message: message as string, page: page as string } }
}

/**
 * The handle a page path is about, if any: `/niraj/edit` and `/niraj` both name
 * `niraj`, while `/app` and `/help/minting` name nothing -- the first segment is
 * a reserved route, and `validateHandle` is the same rule the profile routes
 * use. Pure, so the attribution rule is testable without D1.
 */
export function profileHandleFromPage(page: string): string | null {
  const [segment] = page.split('?')[0].split('/').filter(Boolean)
  if (!segment) return null
  const handle = normalizeHandle(segment)
  return validateHandle(handle).ok ? handle : null
}
