/**
 * Blocking a profile, as a pure function.
 *
 * Same shape as the report parser, and for the same reason: one contract used
 * by the API and (indirectly) the form.
 */

import { FieldReader, type Validated } from '../validation/field'
import { HANDLE_MAX_LENGTH } from '../validation/handle'

export type BlockTarget = { handle: string }

/** `{ handle }` -- the profile to block or unblock. Existence is the handler's lookup. */
export function parseBlockTarget(body: unknown): Validated<BlockTarget> {
  const reader = new FieldReader(body)
  const handle = reader.text('handle', HANDLE_MAX_LENGTH)

  const errors = [...reader.errors]
  if (handle === undefined && !reader.has('handle')) {
    errors.push({ field: 'handle', reason: 'REQUIRED' })
  }

  if (errors.length > 0 || handle === undefined) return { ok: false, errors }
  return { ok: true, value: { handle } }
}
