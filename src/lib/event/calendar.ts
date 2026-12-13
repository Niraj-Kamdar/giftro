/**
 * The .ics export for one event (F-072).
 *
 * RFC 5545 is picky in three ways that a naive string template gets wrong, and
 * each is handled here:
 *
 * - **CRLF line endings.** A calendar built with `\n` opens in some clients and
 *   silently not in others.
 * - **Escaping.** Commas, semicolons, backslashes and newlines are structural in
 *   a text property; a title like "AMA: what, why?" breaks the file unescaped.
 * - **Folding.** A line over 75 octets must be folded with a leading space on
 *   the continuation, and the fold must not split a multi-byte character.
 *
 * Times are UTC instants with a trailing `Z`, which every client understands
 * and which needs no VTIMEZONE block. An event with no end gets two hours,
 * the same default a calendar app offers.
 */

export type CalendarEvent = {
  id: string
  title: string
  description: string | null
  startsAt: string
  endsAt: string | null
  location: string | null
  url: string | null
  status: 'SCHEDULED' | 'CANCELLED'
  createdAt: string
}

export type CalendarOrg = { handle: string; displayName: string }

const DEFAULT_DURATION_MS = 2 * 60 * 60 * 1000

/** `2026-12-20T18:00:00.000Z` -> `20261220T180000Z`. */
export function compactUtc(iso: string): string {
  return new Date(iso)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '')
}

export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n')
}

const encoder = new TextEncoder()

/**
 * Folds one content line at 75 octets (the limit is bytes, not characters).
 * Continuation lines begin with a space, which the 75 also counts.
 */
export function foldIcsLine(line: string): string {
  if (encoder.encode(line).length <= 75) return line

  const parts: string[] = []
  let current = ''
  let bytes = 0

  for (const char of line) {
    const size = encoder.encode(char).length
    if (bytes + size > 75) {
      parts.push(current)
      current = ` ${char}`
      bytes = 1 + size
    } else {
      current += char
      bytes += size
    }
  }
  parts.push(current)
  return parts.join('\r\n')
}

function addDefaultEnd(startsAt: string): string {
  return new Date(Date.parse(startsAt) + DEFAULT_DURATION_MS).toISOString()
}

/**
 * A complete, publishable VCALENDAR. `origin` is only used to point the
 * description back at the Giftro page when the event has no external url.
 */
export function buildEventCalendar(
  event: CalendarEvent,
  org: CalendarOrg,
  origin = 'https://giftro.fun',
): string {
  const page = `${origin}/events/${event.id}`
  const endsAt = event.endsAt ?? addDefaultEnd(event.startsAt)

  const description = [
    event.description,
    `Hosted by ${org.displayName} (@${org.handle}) on Giftro.`,
    page,
  ]
    .filter((part): part is string => Boolean(part))
    .join('\n')

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Giftro//Events//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${event.id}@giftro.fun`,
    `DTSTAMP:${compactUtc(event.createdAt)}`,
    `DTSTART:${compactUtc(event.startsAt)}`,
    `DTEND:${compactUtc(endsAt)}`,
    `SUMMARY:${escapeIcsText(event.title)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    `URL:${event.url ?? page}`,
    `STATUS:${event.status === 'CANCELLED' ? 'CANCELLED' : 'CONFIRMED'}`,
    ...(event.location ? [`LOCATION:${escapeIcsText(event.location)}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ]

  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`
}
