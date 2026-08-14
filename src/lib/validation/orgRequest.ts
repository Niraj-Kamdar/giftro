/**
 * What an org asks for, and what the admin answers.
 *
 * A request is a profile that has not been created yet, plus the two things a
 * human needs in order to decide: who to ask, and why they say they are the
 * org. So the request body is exactly a `POST /api/profile` body with `contact`
 * and `note` alongside — the same fields, the same errors, one form.
 *
 * The handle is validated but deliberately not checked for availability. A
 * taken handle is a request worth filing, not a request to refuse; see
 * `0003_org_request.sql`.
 */

import { FieldReader, type FieldError, type Validated } from './field'
import { validateHandle } from './handle'
import { parseProfileCreate, type ProfileCreate } from './profile'

export const MAX_CONTACT_LENGTH = 160
export const MAX_NOTE_LENGTH = 500

export type OrgRequestCreate = {
  contact: string
  note: string | null
  /** The profile approval will create. Always `kind: 'ORG'`. */
  profile: ProfileCreate
}

export function parseOrgRequestCreate(body: unknown): Validated<OrgRequestCreate> {
  const reader = new FieldReader(body)
  const contact = reader.text('contact', MAX_CONTACT_LENGTH)
  const note = reader.nullableText('note', MAX_NOTE_LENGTH)

  const errors: FieldError[] = [...reader.errors]
  if (contact === undefined && !reader.has('contact')) {
    errors.push({ field: 'contact', reason: 'REQUIRED' })
  }

  const profile = parseProfileCreate(body)
  if (!profile.ok) errors.push(...profile.errors)

  // This endpoint creates orgs and nothing else. A USER body here is a client
  // bug — /api/profile is the route for those, and it needs no approval.
  if (profile.ok && profile.value.kind !== 'ORG') {
    errors.push({ field: 'kind', reason: 'NOT_ALLOWED' })
  }

  if (errors.length > 0 || contact === undefined || !profile.ok) {
    return { ok: false, errors }
  }

  return { ok: true, value: { contact, note: note ?? null, profile: profile.value } }
}

export const ORG_DECISIONS = ['APPROVE', 'REJECT'] as const
export type OrgDecision = (typeof ORG_DECISIONS)[number]

export type OrgRequestDecision = {
  decision: OrgDecision
  /** The admin's reason, kept on the request. */
  note: string | null
  /**
   * Where the current holder of the handle goes, when approving over one that
   * is already claimed. Naming it is what makes a transfer deliberate: without
   * it, approving over a claimed handle fails rather than quietly evicting
   * whoever is there.
   */
  releaseTo: string | null
}

export function parseOrgRequestDecision(body: unknown): Validated<OrgRequestDecision> {
  const reader = new FieldReader(body)
  const decision = reader.enum('decision', ORG_DECISIONS)
  const note = reader.nullableText('note', MAX_NOTE_LENGTH)
  // `null` means the same as absent here: no transfer.
  const rawRelease = reader.nullableText('releaseTo', 64)

  const errors: FieldError[] = [...reader.errors]
  if (decision === undefined && !reader.has('decision')) {
    errors.push({ field: 'decision', reason: 'REQUIRED' })
  }

  let releaseTo: string | null = null
  if (rawRelease !== undefined && rawRelease !== null) {
    const result = validateHandle(rawRelease)
    if (result.ok) releaseTo = result.handle
    else errors.push({ field: 'releaseTo', reason: result.reason })
  }

  if (errors.length > 0 || decision === undefined) return { ok: false, errors }
  return { ok: true, value: { decision, note: note ?? null, releaseTo } }
}
