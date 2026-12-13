/**
 * Event queries.
 *
 * Three rules this module keeps:
 *
 * - **The public shape has no secrets.** `Event` never carries
 *   `checkin_code_hash`; the one function that needs it (`readCheckinCodeHash`)
 *   returns it alone, and nothing maps it into a row that gets serialised.
 * - **Counts are derived, never stored.** Going, maybe and checked-in are
 *   correlated subqueries at read time, so there is no counter to drift.
 * - **A duplicate is a result, not an exception.** The unique indexes are the
 *   concurrency guard; this layer turns their violation into
 *   `{ ok: false, reason: 'SLUG_TAKEN' }` so the API can answer 409.
 */

import type { EventCreate, EventPatch, EventRsvpStatus, EventStatus } from '../validation/event'
import { isUniqueViolation } from './profile'

export type Event = {
  id: string
  orgProfileId: string
  slug: string
  title: string
  description: string | null
  startsAt: string
  endsAt: string | null
  location: string | null
  url: string | null
  capacity: number | null
  status: EventStatus
  createdAt: string
  updatedAt: string
}

export type EventCounts = {
  going: number
  maybe: number
  cancelled: number
  checkedIn: number
}

/** The public/console shape: the event plus who hosts it and how many answered. */
export type EventWithOrg = Event & {
  orgHandle: string
  orgDisplayName: string
  orgVerified: boolean
  goingCount: number
  maybeCount: number
  checkinCount: number
}

export type EventAttendee = {
  profileId: string
  handle: string
  displayName: string
  status: EventRsvpStatus
  checkedInAt: string | null
}

type EventRow = {
  id: string
  org_profile_id: string
  slug: string
  title: string
  description: string | null
  starts_at: string
  ends_at: string | null
  location: string | null
  url: string | null
  capacity: number | null
  status: EventStatus
  created_at: string
  updated_at: string
}

type EventWithOrgRow = EventRow & {
  org_handle: string
  org_display_name: string
  org_verified: number
  going_count: number
  maybe_count: number
  checkin_count: number
}

function toEvent(row: EventRow): Event {
  return {
    id: row.id,
    orgProfileId: row.org_profile_id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    location: row.location,
    url: row.url,
    capacity: row.capacity,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function toEventWithOrg(row: EventWithOrgRow): EventWithOrg {
  return {
    ...toEvent(row),
    orgHandle: row.org_handle,
    orgDisplayName: row.org_display_name,
    orgVerified: row.org_verified === 1,
    goingCount: row.going_count,
    maybeCount: row.maybe_count,
    checkinCount: row.checkin_count,
  }
}

/** The three counters every event read wants, kept in one place so they agree. */
const COUNTS = `
  (SELECT COUNT(*) FROM event_rsvp r WHERE r.event_id = e.id AND r.status = 'GOING') AS going_count,
  (SELECT COUNT(*) FROM event_rsvp r WHERE r.event_id = e.id AND r.status = 'MAYBE') AS maybe_count,
  (SELECT COUNT(*) FROM event_checkin c WHERE c.event_id = e.id) AS checkin_count`

const WITH_ORG = `
  FROM event e
  JOIN profile p ON p.id = e.org_profile_id`

/* ── Events ────────────────────────────────────────────────────────────── */

export type InsertEventResult = { ok: true; event: Event } | { ok: false; reason: 'SLUG_TAKEN' }

export async function insertEvent(
  db: D1Database,
  orgProfileId: string,
  input: EventCreate,
  now = new Date().toISOString(),
): Promise<InsertEventResult> {
  try {
    const row = await db
      .prepare(
        `INSERT INTO event (
           id, org_profile_id, slug, title, description, starts_at, ends_at,
           location, url, capacity, status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SCHEDULED', ?, ?)
         RETURNING *`,
      )
      .bind(
        crypto.randomUUID(),
        orgProfileId,
        input.slug,
        input.title,
        input.description,
        input.startsAt,
        input.endsAt,
        input.location,
        input.url,
        input.capacity,
        now,
        now,
      )
      .first<EventRow>()

    return { ok: true, event: toEvent(row!) }
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: 'SLUG_TAKEN' }
    throw error
  }
}

export async function findEventById(db: D1Database, id: string): Promise<Event | null> {
  const row = await db.prepare('SELECT * FROM event WHERE id = ?').bind(id).first<EventRow>()
  return row ? toEvent(row) : null
}

export async function findEventWithOrg(db: D1Database, id: string): Promise<EventWithOrg | null> {
  const row = await db
    .prepare(
      `SELECT e.*, p.handle AS org_handle, p.display_name AS org_display_name,
                     p.verified AS org_verified, ${COUNTS}
              ${WITH_ORG}
              WHERE e.id = ?`,
    )
    .bind(id)
    .first<EventWithOrgRow>()
  return row ? toEventWithOrg(row) : null
}

export async function listEventsByOrg(
  db: D1Database,
  orgProfileId: string,
): Promise<EventWithOrg[]> {
  const { results } = await db
    .prepare(
      `SELECT e.*, p.handle AS org_handle, p.display_name AS org_display_name,
              p.verified AS org_verified, ${COUNTS}
       ${WITH_ORG}
       WHERE e.org_profile_id = ?
       ORDER BY e.starts_at DESC`,
    )
    .bind(orgProfileId)
    .all<EventWithOrgRow>()
  return results.map(toEventWithOrg)
}

/** Everything public and still upcoming, soonest first. */
export async function listUpcomingEvents(
  db: D1Database,
  now = new Date().toISOString(),
  limit = 50,
): Promise<EventWithOrg[]> {
  const { results } = await db
    .prepare(
      `SELECT e.*, p.handle AS org_handle, p.display_name AS org_display_name,
              p.verified AS org_verified, ${COUNTS}
       ${WITH_ORG}
       WHERE e.status = 'SCHEDULED' AND COALESCE(e.ends_at, e.starts_at) >= ?
       ORDER BY e.starts_at ASC
       LIMIT ?`,
    )
    .bind(now, limit)
    .all<EventWithOrgRow>()
  return results.map(toEventWithOrg)
}

const PATCH_COLUMNS: Record<keyof EventPatch, string> = {
  slug: 'slug',
  title: 'title',
  description: 'description',
  startsAt: 'starts_at',
  endsAt: 'ends_at',
  location: 'location',
  url: 'url',
  capacity: 'capacity',
}

/** Returns `null` for an unknown id; a slug collision still throws (the API 409s). */
export async function updateEvent(
  db: D1Database,
  id: string,
  patch: EventPatch,
  now = new Date().toISOString(),
): Promise<Event | null> {
  const sets: string[] = []
  const values: unknown[] = []

  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    sets.push(`${PATCH_COLUMNS[key as keyof EventPatch]} = ?`)
    values.push(value)
  }

  if (sets.length === 0) return findEventById(db, id)

  sets.push('updated_at = ?')
  values.push(now, id)

  const row = await db
    .prepare(`UPDATE event SET ${sets.join(', ')} WHERE id = ? RETURNING *`)
    .bind(...values)
    .first<EventRow>()
  return row ? toEvent(row) : null
}

export async function cancelEvent(
  db: D1Database,
  id: string,
  now = new Date().toISOString(),
): Promise<boolean> {
  const result = await db
    .prepare("UPDATE event SET status = 'CANCELLED', updated_at = ? WHERE id = ?")
    .bind(now, id)
    .run()
  return (result.meta.changes ?? 0) > 0
}

/* ── Check-in code ─────────────────────────────────────────────────────── */

export async function setCheckinCodeHash(
  db: D1Database,
  id: string,
  codeHash: string,
  now = new Date().toISOString(),
): Promise<boolean> {
  const result = await db
    .prepare('UPDATE event SET checkin_code_hash = ?, updated_at = ? WHERE id = ?')
    .bind(codeHash, now, id)
    .run()
  return (result.meta.changes ?? 0) > 0
}

/**
 * The one read that touches the hash. Deliberately returns a bare string so it
 * cannot be spread into an `Event` and serialised by accident.
 */
export async function readCheckinCodeHash(db: D1Database, id: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT checkin_code_hash FROM event WHERE id = ?')
    .bind(id)
    .first<{ checkin_code_hash: string | null }>()
  return row?.checkin_code_hash ?? null
}

/* ── RSVPs ─────────────────────────────────────────────────────────────── */

export async function findRsvp(
  db: D1Database,
  eventId: string,
  profileId: string,
): Promise<EventRsvpStatus | null> {
  const row = await db
    .prepare('SELECT status FROM event_rsvp WHERE event_id = ? AND profile_id = ?')
    .bind(eventId, profileId)
    .first<{ status: EventRsvpStatus }>()
  return row?.status ?? null
}

export async function upsertRsvp(
  db: D1Database,
  eventId: string,
  profileId: string,
  status: EventRsvpStatus,
  now = new Date().toISOString(),
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO event_rsvp (event_id, profile_id, status, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (event_id, profile_id) DO UPDATE SET status = excluded.status`,
    )
    .bind(eventId, profileId, status, now)
    .run()
}

export async function countGoing(db: D1Database, eventId: string): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM event_rsvp WHERE event_id = ? AND status = 'GOING'")
    .bind(eventId)
    .first<{ n: number }>()
  return row?.n ?? 0
}

export async function countRsvps(db: D1Database, eventId: string): Promise<EventCounts> {
  const row = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM event_rsvp WHERE event_id = ?1 AND status = 'GOING') AS going,
         (SELECT COUNT(*) FROM event_rsvp WHERE event_id = ?1 AND status = 'MAYBE') AS maybe,
         (SELECT COUNT(*) FROM event_rsvp WHERE event_id = ?1 AND status = 'CANCELLED') AS cancelled,
         (SELECT COUNT(*) FROM event_checkin WHERE event_id = ?1) AS checked_in`,
    )
    .bind(eventId)
    .first<{ going: number; maybe: number; cancelled: number; checked_in: number }>()

  return {
    going: row?.going ?? 0,
    maybe: row?.maybe ?? 0,
    cancelled: row?.cancelled ?? 0,
    checkedIn: row?.checked_in ?? 0,
  }
}

export async function listAttendees(db: D1Database, eventId: string): Promise<EventAttendee[]> {
  const { results } = await db
    .prepare(
      `SELECT r.profile_id, p.handle, p.display_name, r.status, c.checked_in_at
         FROM event_rsvp r
         JOIN profile p ON p.id = r.profile_id
    LEFT JOIN event_checkin c
           ON c.event_id = r.event_id AND c.profile_id = r.profile_id
        WHERE r.event_id = ?
        ORDER BY r.created_at`,
    )
    .bind(eventId)
    .all<{
      profile_id: string
      handle: string
      display_name: string
      status: EventRsvpStatus
      checked_in_at: string | null
    }>()

  return results.map((row) => ({
    profileId: row.profile_id,
    handle: row.handle,
    displayName: row.display_name,
    status: row.status,
    checkedInAt: row.checked_in_at,
  }))
}

/* ── Check-ins ─────────────────────────────────────────────────────────── */

export async function findCheckin(
  db: D1Database,
  eventId: string,
  profileId: string,
): Promise<{ checkedInAt: string } | null> {
  const row = await db
    .prepare('SELECT checked_in_at FROM event_checkin WHERE event_id = ? AND profile_id = ?')
    .bind(eventId, profileId)
    .first<{ checked_in_at: string }>()
  return row ? { checkedInAt: row.checked_in_at } : null
}

/**
 * `false` means this profile is already checked in -- the primary key did the
 * deciding, not a read-then-write.
 */
export async function insertCheckin(
  db: D1Database,
  eventId: string,
  profileId: string,
  codeHash: string,
  now = new Date().toISOString(),
): Promise<boolean> {
  const result = await db
    .prepare(
      `INSERT INTO event_checkin (event_id, profile_id, checked_in_at, code_hash)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (event_id, profile_id) DO NOTHING`,
    )
    .bind(eventId, profileId, now, codeHash)
    .run()
  return (result.meta.changes ?? 0) > 0
}
