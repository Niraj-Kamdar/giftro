/**
 * Event endpoints: the org's CRUD, a person's RSVP and the door check-in.
 *
 * The gate is the same shape as the badge console's, re-stated here rather than
 * imported because `requireOrgAccess` is private to `api/badge.ts`: first a
 * wallet identity (401), then ownership (which claims an ownerless profile,
 * exactly like /edit), then an invited member's role. VIEWER reads, ISSUER
 * writes events, ADMIN is reserved for team management elsewhere. The UI
 * mirrors this so nobody is shown a button that would 403; the mirror grants
 * nothing.
 *
 * Check-in is the one write a non-org wallet makes, and it is gated by three
 * independent things: a session, a check-in code whose hash the event holds,
 * and the (event, profile) primary key that makes a second scan a 409 rather
 * than a second attendance badge.
 */

import { requireProfileOwner, resolveAuthenticatedWallet } from '../auth/ownership'
import type { SessionConfig } from '../auth/session'
import { findOrgMember, insertBadgeTemplate, issueBadge, listBadgeTemplates } from '../db/badge'
import {
  cancelEvent,
  countGoing,
  countRsvps,
  findCheckin,
  findEventById,
  findRsvp,
  insertCheckin,
  insertEvent,
  listEventsByOrg,
  readCheckinCodeHash,
  setCheckinCodeHash,
  updateEvent,
  upsertRsvp,
  type Event,
} from '../db/event'
import {
  findProfileByHandle,
  findProfileByOwnerId,
  isUniqueViolation,
  type Profile,
} from '../db/profile'
import { generateCheckinCode, hashCheckinCode, verifyCheckinCode } from '../event/code'
import { MAX_BADGE_DESCRIPTION, MAX_BADGE_NAME, type OrgRole } from '../validation/badge'
import {
  isValidEventWindow,
  parseCheckinCode,
  parseEventCreate,
  parseEventPatch,
  parseEventRsvp,
} from '../validation/event'
import { normalizeHandle } from '../validation/handle'
import { apiError, invalidBody, json, noContent, notFound, readJsonBody, runWrite } from './http'

/* ── The org gate ──────────────────────────────────────────────────────── */

export type EventCapability = 'READ' | 'ISSUE'

type EventOrgAccess =
  { ok: true; profile: Profile; wallet: string; role: OrgRole } | { ok: false; response: Response }

async function requireEventOrgAccess(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
  capability: EventCapability,
): Promise<EventOrgAccess> {
  const profile = await findProfileByHandle(db, normalizeHandle(handle))
  if (!profile) return { ok: false, response: notFound('profile') }

  const owned = await requireProfileOwner(db, profile, request, config)
  if (owned.ok) {
    return { ok: true, profile: owned.profile, wallet: owned.wallet.walletAddress, role: 'OWNER' }
  }
  if (owned.response.status === 401) return owned

  // Not the owner: re-prove the wallet so membership can be looked up, then
  // decide by role. Viewers may read; issuing roles may write.
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth

  const member = await findOrgMember(db, profile.id, auth.wallet.walletAddress)
  if (!member) return owned
  if (capability === 'ISSUE' && member.role === 'VIEWER') {
    return { ok: false, response: apiError(403, 'FORBIDDEN', 'Viewers cannot manage events.') }
  }

  return { ok: true, profile, wallet: auth.wallet.walletAddress, role: member.role }
}

/** A session and a profile, for the attendee-facing writes. */
type AttendeeAccess =
  { ok: true; profile: Profile; wallet: string } | { ok: false; response: Response }

async function requireAttendee(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<AttendeeAccess> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth

  const profile = await findProfileByOwnerId(db, auth.wallet.walletAddress)
  if (!profile) {
    return {
      ok: false,
      response: apiError(403, 'FORBIDDEN', 'Claim a Giftro handle before doing this.'),
    }
  }
  return { ok: true, profile, wallet: auth.wallet.walletAddress }
}

/* ── Org CRUD ──────────────────────────────────────────────────────────── */

export async function handleListOrgEvents(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const access = await requireEventOrgAccess(db, handle, request, config, 'READ')
  if (!access.ok) return access.response

  return json({ events: await listEventsByOrg(db, access.profile.id) })
}

export async function handleCreateEvent(
  db: D1Database,
  handle: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const access = await requireEventOrgAccess(db, handle, request, config, 'ISSUE')
  if (!access.ok) return access.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseEventCreate(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const written = await runWrite(() => insertEvent(db, access.profile.id, parsed.value))
  if (!written.ok) return written.response
  if (!written.value.ok) {
    return apiError(409, 'ALREADY_EXISTS', 'This org already has an event with that slug.')
  }

  const event = written.value.event

  // The plaintext is returned exactly once; only the hash is stored. A failed
  // code write must not fail the event that already exists -- the console can
  // rotate one in, so it reports `null` instead.
  const code = generateCheckinCode()
  const codeHash = await hashCheckinCode(event.id, code)
  const codeWritten = await runWrite(() => setCheckinCodeHash(db, event.id, codeHash))

  return json({ event, checkinCode: codeWritten.ok ? code : null }, 201, {
    location: `/events/${event.id}`,
  })
}

export async function handleUpdateEvent(
  db: D1Database,
  handle: string,
  id: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const access = await requireEventOrgAccess(db, handle, request, config, 'ISSUE')
  if (!access.ok) return access.response

  const event = await findEventById(db, id)
  if (!event || event.orgProfileId !== access.profile.id) return notFound('event')

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseEventPatch(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  // The window spans old and new values, so it is checked after the merge.
  const startsAt = parsed.value.startsAt ?? event.startsAt
  const endsAt = parsed.value.endsAt !== undefined ? parsed.value.endsAt : event.endsAt
  if (!isValidEventWindow(startsAt, endsAt)) {
    return invalidBody([{ field: 'endsAt', reason: 'MUST_BE_AFTER_START' }])
  }

  try {
    const updated = await updateEvent(db, id, parsed.value)
    return updated ? json(updated) : notFound('event')
  } catch (error) {
    if (isUniqueViolation(error)) {
      return apiError(409, 'ALREADY_EXISTS', 'This org already has an event with that slug.')
    }
    throw error
  }
}

/** Cancel keeps the row: attendees and their badges outlive the event. */
export async function handleCancelEvent(
  db: D1Database,
  handle: string,
  id: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const access = await requireEventOrgAccess(db, handle, request, config, 'ISSUE')
  if (!access.ok) return access.response

  const event = await findEventById(db, id)
  if (!event || event.orgProfileId !== access.profile.id) return notFound('event')

  await cancelEvent(db, id)
  return noContent()
}

/**
 * Issues a fresh check-in code, invalidating the previous QR. Returns the
 * plaintext once; the console has no way to display it again by design.
 */
export async function handleRotateCheckinCode(
  db: D1Database,
  handle: string,
  id: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const access = await requireEventOrgAccess(db, handle, request, config, 'ISSUE')
  if (!access.ok) return access.response

  const event = await findEventById(db, id)
  if (!event || event.orgProfileId !== access.profile.id) return notFound('event')

  const code = generateCheckinCode()
  await setCheckinCodeHash(db, id, await hashCheckinCode(id, code))
  return json({ code })
}

/* ── RSVP ──────────────────────────────────────────────────────────────── */

export async function handleRsvpEvent(
  db: D1Database,
  id: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const access = await requireAttendee(db, request, config)
  if (!access.ok) return access.response

  const event = await findEventById(db, id)
  if (!event) return notFound('event')
  if (event.status === 'CANCELLED') {
    return apiError(409, 'VALIDATION_FAILED', 'This event was cancelled.')
  }

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseEventRsvp(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  // Capacity bounds GOING only. A MAYBE is not taking a seat, and moving off
  // GOING is always allowed.
  if (parsed.value === 'GOING' && event.capacity !== null) {
    const current = await findRsvp(db, id, access.profile.id)
    if (current !== 'GOING' && (await countGoing(db, id)) >= event.capacity) {
      return apiError(409, 'VALIDATION_FAILED', 'This event is full.')
    }
  }

  await upsertRsvp(db, id, access.profile.id, parsed.value)
  return json({ status: parsed.value, counts: await countRsvps(db, id) })
}

/* ── Check-in ──────────────────────────────────────────────────────────── */

function attendanceTemplateName(event: Event): string {
  return `Attended: ${event.title}`.slice(0, MAX_BADGE_NAME)
}

/**
 * The ATTENDANCE template for one event, created on first check-in. It is
 * found by its derived name rather than a stored id, so a rename creates a
 * second template instead of silently re-pointing an old badge -- the old
 * badges keep the name they were issued under.
 */
async function ensureAttendanceTemplate(db: D1Database, event: Event): Promise<string | null> {
  const name = attendanceTemplateName(event)
  const find = async () =>
    (await listBadgeTemplates(db, event.orgProfileId)).find((template) => template.name === name)

  const existing = await find()
  if (existing) return existing.id

  const created = await insertBadgeTemplate(db, event.orgProfileId, {
    kind: 'ATTENDANCE',
    name,
    description: `Checked in at ${event.title}`.slice(0, MAX_BADGE_DESCRIPTION),
  })
  if (created.ok) return created.template.id

  // Lost a race against another scanner: the other insert won, read it back.
  return (await find())?.id ?? null
}

export async function handleCheckinEvent(
  db: D1Database,
  id: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const access = await requireAttendee(db, request, config)
  if (!access.ok) return access.response

  const event = await findEventById(db, id)
  if (!event) return notFound('event')
  if (event.status === 'CANCELLED') {
    return apiError(409, 'VALIDATION_FAILED', 'This event was cancelled.')
  }

  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const parsed = parseCheckinCode(body.body)
  if (!parsed.ok) return invalidBody(parsed.errors)

  const codeHash = await hashCheckinCode(id, parsed.value)
  const stored = await readCheckinCodeHash(db, id)
  if (!(await verifyCheckinCode(stored, id, parsed.value))) {
    return apiError(403, 'FORBIDDEN', 'That check-in code is not valid for this event.')
  }

  if (await findCheckin(db, id, access.profile.id)) {
    return apiError(409, 'ALREADY_EXISTS', 'You are already checked in to this event.')
  }

  // Badge before check-in row: issueBadge is idempotent through its unique
  // index, so a failure between the two leaves a badge but no check-in, and a
  // retry finishes the job. The reverse order would leave a check-in that can
  // never earn its badge.
  const templateId = await ensureAttendanceTemplate(db, event)
  let badgeId: string | null = null
  if (templateId) {
    const issued = await issueBadge(db, {
      templateId,
      issuerProfileId: event.orgProfileId,
      recipientProfileId: access.profile.id,
      recipientWallet: access.profile.ownerId,
      status: 'CLAIMED',
      claimCode: null,
      note: `Checked in at ${event.title}`,
    })
    if (issued.ok) badgeId = issued.badge.id
  }

  const inserted = await insertCheckin(db, id, access.profile.id, codeHash)
  if (!inserted) {
    return apiError(409, 'ALREADY_EXISTS', 'You are already checked in to this event.')
  }

  // Attending is going, whatever the RSVP said before.
  await upsertRsvp(db, id, access.profile.id, 'GOING')

  return json({
    checkedInAt: new Date().toISOString(),
    badgeId,
    counts: await countRsvps(db, id),
  })
}
