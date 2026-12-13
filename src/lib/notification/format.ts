/**
 * Display-only derivations for the inbox. Pure, so they are tested without a
 * DOM and cannot quietly depend on when the component happened to render.
 */

/**
 * A compact age for a notification: `now`, `5m`, `2h`, `3d`, then the date.
 *
 * Parsed from the ISO string rather than handed to a locale formatter: the
 * inbox shows one thing per row, and the exact clock time is noise next to
 * "2h". A future timestamp (clock skew) clamps to `now` instead of rendering
 * `-1m`.
 */
export function relativeTime(iso: string, now = Date.now()): string {
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return ''

  const seconds = Math.max(0, Math.floor((now - then) / 1000))
  if (seconds < 60) return 'now'

  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`

  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`

  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d`

  return iso.slice(0, 10)
}

/** What the bell's badge says: the number, capped so it cannot widen the bell. */
export function unreadLabel(unread: number): string | null {
  if (unread <= 0) return null
  return unread > 9 ? '9+' : String(unread)
}
