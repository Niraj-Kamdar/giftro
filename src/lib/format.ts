/**
 * Locale-safe display formatting (X-139).
 *
 * Two bugs this exists to prevent, both of which have already happened here:
 *
 *  - A stored *date* handed to `new Date('2021-03-01')` becomes UTC midnight,
 *    which renders as FEB for anyone west of Greenwich. A date is not an
 *    instant: it is parsed from its parts and formatted in UTC.
 *  - A *number* handed to the runtime's default locale renders differently on
 *    the server than in the visitor's browser (`1,234` vs `1.234`), which is a
 *    hydration mismatch in a `client:load` island and a surprise in a `toLocaleString()`.
 *    The app ships one locale, so formatting is pinned to it rather than to
 *    whatever the machine happens to be set to.
 *
 * An instant (a timestamp with a time of day) *is* local by nature, so
 * `formatDateTime` keeps the visitor's timezone by default and takes one
 * explicitly when the caller has a better answer than the machine.
 */

/** The one locale the app is fully translated into; Intl data ships with it. */
export const DISPLAY_LOCALE = 'en'

const isFiniteNumber = (value: number): boolean => Number.isFinite(value)

/** `1234567` → `1,234,567`. Never `NaN`, never a locale the UI did not choose. */
export function formatNumber(value: number): string {
  if (!isFiniteNumber(value)) return '0'
  return new Intl.NumberFormat(DISPLAY_LOCALE).format(value)
}

/**
 * A calendar date (`YYYY-MM-DD`, or an ISO string whose date part matters) as
 * `Mar 1, 2021`. Parsed from its parts and formatted in UTC, so it reads the
 * same in every timezone.
 */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!match) return iso

  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  if (Number.isNaN(date.getTime())) return iso

  return new Intl.DateTimeFormat(DISPLAY_LOCALE, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(date)
}

/**
 * A timestamp as a date and a time. This one is an *instant*, so it is local
 * unless the caller names a zone.
 */
export function formatDateTime(
  iso: string | null | undefined,
  timeZone?: string,
): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''

  try {
    return new Intl.DateTimeFormat(DISPLAY_LOCALE, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone,
    }).format(date)
  } catch {
    // An unknown zone is the caller's typo, not the visitor's problem: fall
    // back to local rather than throwing inside a render.
    return new Intl.DateTimeFormat(DISPLAY_LOCALE, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(date)
  }
}
