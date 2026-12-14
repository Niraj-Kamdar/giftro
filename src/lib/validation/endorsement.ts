/**
 * What an endorsement is, as a pure function.
 *
 * The cap is the contract the form, the API and the migration share, so it
 * lives here once. `FieldReader.text` cleans before measuring, which is what
 * makes the counter in the form agree with what is stored: zero-width padding
 * and bidi overrides do not count toward 280.
 */

import { FieldReader, type Validated } from './field'

/** Long enough for a real paragraph, short enough to read on a sheet. */
export const MAX_ENDORSEMENT_LENGTH = 280

export type EndorsementCreate = { body: string }

export function parseEndorsementCreate(body: unknown): Validated<EndorsementCreate> {
  const reader = new FieldReader(body)
  const text = reader.text('body', MAX_ENDORSEMENT_LENGTH)

  const errors = [...reader.errors]
  if (text === undefined && !reader.has('body')) {
    errors.push({ field: 'body', reason: 'REQUIRED' })
  }

  if (errors.length > 0 || text === undefined) return { ok: false, errors }
  return { ok: true, value: { body: text } }
}

export type EndorsementVisibility = { hidden: boolean }

/** `{ hidden: true }` hides it from the target's public wall; `false` restores it. */
export function parseEndorsementVisibility(body: unknown): Validated<EndorsementVisibility> {
  const reader = new FieldReader(body)
  const hidden = reader.bool('hidden')

  const errors = [...reader.errors]
  if (hidden === undefined && !reader.has('hidden')) {
    errors.push({ field: 'hidden', reason: 'REQUIRED' })
  }

  if (errors.length > 0 || hidden === undefined) return { ok: false, errors }
  return { ok: true, value: { hidden } }
}
