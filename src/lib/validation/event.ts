/**
 * Event rules.
 *
 * Pure: no D1, no React, no crypto. The API parses a request body with these,
 * the org console uses the same constants for its inputs, and the check-in page
 * reads the code shape from here.
 *
 * Two decisions worth stating:
 *
 * - **Instants, not dates.** An event starts at a time, so every timestamp is
 *   normalised to ISO 8601 UTC before it reaches D1. That also makes text
 *   comparison correct, which is what the upcoming-events query relies on.
 * - **The slug is derived, not required.** The console may send one, but a
 *   title alone is enough: `slugifyEventTitle` produces the readable default,
 *   and the unique (org, slug) index is what reports a collision.
 */

import { FieldReader, type FieldError, type Validated } from './field'

export const MAX_EVENT_TITLE = 120
export const MAX_EVENT_DESCRIPTION = 2000
export const MAX_EVENT_LOCATION = 160
export const MAX_EVENT_URL = 512
export const MAX_EVENT_SLUG = 48
export const MAX_EVENT_CAPACITY = 100_000

export const EVENT_STATUSES = ['SCHEDULED', 'CANCELLED'] as const
export type EventStatus = (typeof EVENT_STATUSES)[number]

export const EVENT_RSVP_STATUSES = ['GOING', 'MAYBE', 'CANCELLED'] as const
export type EventRsvpStatus = (typeof EVENT_RSVP_STATUSES)[number]

export type EventFields = {
  slug: string
  title: string
  description: string | null
  startsAt: string
  endsAt: string | null
  location: string | null
  url: string | null
  capacity: number | null
}

export type EventCreate = EventFields
export type EventPatch = Partial<EventFields>

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function isValidEventSlug(value: string): boolean {
  return value.length > 0 && value.length <= MAX_EVENT_SLUG && SLUG.test(value)
}

/**
 * A title in, a URL-safe default out. Accents are folded rather than dropped
 * so `Café Night` and `Cafe Night` agree; anything that is not a letter or a
 * digit becomes a hyphen. An all-punctuation title still gets a slug, because
 * the column is NOT NULL and the console should not have to special-case it.
 */
export function slugifyEventTitle(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_EVENT_SLUG)
    .replace(/-+$/g, '')
  return slug || 'event'
}

/**
 * `endsAt` must be strictly after `startsAt`. A zero-length event is almost
 * always a typo (the same value pasted twice), and the calendar cannot render
 * it, so it is refused rather than silently stretched.
 */
export function isValidEventWindow(startsAt: string, endsAt: string | null): boolean {
  if (endsAt === null) return true
  return Date.parse(endsAt) > Date.parse(startsAt)
}

/**
 * A timestamp, normalised. Accepts what a browser's `datetime-local` sends
 * (`2026-12-20T18:00`) as well as a full ISO string, because the console
 * converts to UTC before posting but a hand-written request need not.
 */
function toInstant(reader: FieldReader, field: string, value: string): string | undefined {
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) {
    reader.errors.push({ field, reason: 'INVALID' })
    return undefined
  }
  return new Date(ms).toISOString()
}

function readTimestamp(reader: FieldReader, field: string): string | undefined {
  const value = reader.nullableText(field, 40)
  if (value === undefined) return undefined
  if (value === null) {
    reader.errors.push({ field, reason: 'EMPTY' })
    return undefined
  }
  return toInstant(reader, field, value)
}

function readNullableTimestamp(reader: FieldReader, field: string): string | null | undefined {
  const value = reader.nullableText(field, 40)
  if (value === undefined || value === null) return value
  return toInstant(reader, field, value)
}

/** Same rule as a quest link: bare hosts are fine, a non-web scheme is not. */
function readUrl(reader: FieldReader): string | null | undefined {
  const value = reader.nullableText('url', MAX_EVENT_URL)
  if (value === undefined || value === null) return value

  if (/\s/.test(value)) {
    reader.errors.push({ field: 'url', reason: 'CONTAINS_WHITESPACE' })
    return undefined
  }
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(value)
  if (scheme && !['http', 'https'].includes(scheme[1].toLowerCase())) {
    reader.errors.push({ field: 'url', reason: 'UNSUPPORTED_SCHEME' })
    return undefined
  }
  return value
}

function readSlug(reader: FieldReader): string | undefined {
  const value = reader.text('slug', MAX_EVENT_SLUG)
  if (value === undefined) return undefined
  if (!isValidEventSlug(value)) {
    reader.errors.push({ field: 'slug', reason: 'CHARSET' })
    return undefined
  }
  return value
}

export function parseEventCreate(body: unknown): Validated<EventCreate> {
  const reader = new FieldReader(body)
  const title = reader.text('title', MAX_EVENT_TITLE)
  const slug = readSlug(reader)
  const description = reader.nullableText('description', MAX_EVENT_DESCRIPTION)
  const startsAt = readTimestamp(reader, 'startsAt')
  const endsAt = readNullableTimestamp(reader, 'endsAt')
  const location = reader.nullableText('location', MAX_EVENT_LOCATION)
  const url = readUrl(reader)
  const capacity = reader.nullableInt('capacity', 1, MAX_EVENT_CAPACITY)

  const errors: FieldError[] = [...reader.errors]
  if (title === undefined && !reader.has('title')) {
    errors.push({ field: 'title', reason: 'REQUIRED' })
  }
  if (startsAt === undefined && !reader.has('startsAt')) {
    errors.push({ field: 'startsAt', reason: 'REQUIRED' })
  }
  if (startsAt !== undefined && endsAt !== undefined && !isValidEventWindow(startsAt, endsAt)) {
    errors.push({ field: 'endsAt', reason: 'MUST_BE_AFTER_START' })
  }

  if (errors.length > 0 || title === undefined || startsAt === undefined) {
    return { ok: false, errors }
  }

  return {
    ok: true,
    value: {
      slug: slug ?? slugifyEventTitle(title),
      title,
      description: description ?? null,
      startsAt,
      endsAt: endsAt ?? null,
      location: location ?? null,
      url: url ?? null,
      capacity: capacity ?? null,
    },
  }
}

/**
 * A PATCH: only the keys supplied change. The cross-field window check needs
 * the stored event, so the API does it after merging this over the existing row
 * (`isValidEventWindow` is exported for exactly that).
 */
export function parseEventPatch(body: unknown): Validated<EventPatch> {
  const reader = new FieldReader(body)
  const patch: EventPatch = {}

  const title = reader.text('title', MAX_EVENT_TITLE)
  if (title !== undefined) patch.title = title

  const slug = readSlug(reader)
  if (slug !== undefined) patch.slug = slug

  const description = reader.nullableText('description', MAX_EVENT_DESCRIPTION)
  if (description !== undefined) patch.description = description

  const startsAt = readTimestamp(reader, 'startsAt')
  if (startsAt !== undefined) patch.startsAt = startsAt

  const endsAt = readNullableTimestamp(reader, 'endsAt')
  if (endsAt !== undefined) patch.endsAt = endsAt

  const location = reader.nullableText('location', MAX_EVENT_LOCATION)
  if (location !== undefined) patch.location = location

  const url = readUrl(reader)
  if (url !== undefined) patch.url = url

  const capacity = reader.nullableInt('capacity', 1, MAX_EVENT_CAPACITY)
  if (capacity !== undefined) patch.capacity = capacity

  if (!reader.ok) return { ok: false, errors: reader.errors }
  return { ok: true, value: patch }
}

/** `{ status }` from an RSVP button. */
export function parseEventRsvp(body: unknown): Validated<EventRsvpStatus> {
  const reader = new FieldReader(body)
  const status = reader.enum('status', EVENT_RSVP_STATUSES)

  const errors: FieldError[] = [...reader.errors]
  if (status === undefined && !reader.has('status')) {
    errors.push({ field: 'status', reason: 'REQUIRED' })
  }
  if (errors.length > 0 || status === undefined) return { ok: false, errors }
  return { ok: true, value: status }
}

/**
 * The code is normalised to upper case: it is read off a screen or a sticker
 * and typed by a person, and the alphabet it comes from has no lower case.
 */
export function parseCheckinCode(body: unknown): Validated<string> {
  const reader = new FieldReader(body)
  const raw = reader.text('code', 64)

  const errors: FieldError[] = [...reader.errors]
  if (raw === undefined) {
    if (!reader.has('code')) errors.push({ field: 'code', reason: 'REQUIRED' })
    return { ok: false, errors }
  }

  const code = raw.toUpperCase()
  if (!/^[A-Z0-9]{8,32}$/.test(code)) {
    return { ok: false, errors: [...errors, { field: 'code', reason: 'INVALID' }] }
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: code }
}
