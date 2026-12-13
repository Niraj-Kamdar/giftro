/**
 * How an event's instants are shown to a person.
 *
 * The schema stores UTC (there is no time-zone column yet), so the label says
 * UTC rather than quietly rendering the server's zone as if it were the
 * reader's. When events grow a time zone, this is the one place that changes.
 */

const DAY = {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
} as const

const TIME = { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' } as const

export function formatEventWhen(startsAt: string, endsAt: string | null): string {
  const start = new Date(startsAt)
  const day = start.toLocaleDateString('en-US', DAY)
  const from = start.toLocaleTimeString('en-US', TIME)

  if (!endsAt) return `${day} · ${from} UTC`

  const end = new Date(endsAt)
  const sameDay = start.toISOString().slice(0, 10) === end.toISOString().slice(0, 10)
  const to = end.toLocaleTimeString('en-US', TIME)
  return sameDay
    ? `${day} · ${from}–${to} UTC`
    : `${day} · ${from} UTC → ${end.toLocaleDateString('en-US', DAY)} · ${to} UTC`
}

/** `SAT, DEC 20` -- the short form a list row uses. */
export function formatEventDay(startsAt: string): string {
  return new Date(startsAt)
    .toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    })
    .toUpperCase()
}
