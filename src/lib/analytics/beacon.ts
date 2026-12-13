/**
 * Browser half of profile analytics: one view per page load, one click per
 * outbound link, both fire-and-forget.
 *
 * Deliberately a beacon rather than a write inside the sheet's SSR:
 *
 * - The sheet is served with `s-maxage=60`, so Cloudflare can answer a request
 *   without the Worker running at all. A server-side counter would undercount
 *   exactly the popular profiles the edge caches most.
 * - The ETag path returns a body-less 304 before rendering. Counting there
 *   would mean counting revalidations as views, or breaking the 304 to count
 *   them -- neither is acceptable for a page whose whole job is being fast.
 * - Outbound clicks never reach the server, so they need a client event
 *   anyway. Two mechanisms for two halves of one feature would be worse.
 *
 * The cost accepted: no JS (or an ad blocker) means no event, and the beacon
 * can be spoofed. Both are bounded by the server's per-visitor daily dedupe --
 * a view is worth a row, not a page view log.
 *
 * Nothing here reads or sends anything beyond the handle, the event kind and a
 * URL the browser already has. The server reduces that URL to a host.
 */

import type { AnalyticsKind } from './event'

export type SheetEvent = { handle: string; kind: AnalyticsKind; source: string | null }

export const EVENT_ENDPOINT = '/api/analytics/event'

/**
 * Same-origin links are navigation inside the product, not a click worth
 * counting; non-http(s) ones (`mailto:`, `javascript:`) have no host at all.
 */
export function isOutboundHref(href: string, pageHost: string): boolean {
  let url: URL
  try {
    url = new URL(href, `https://${pageHost}`)
  } catch {
    return false
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  return url.hostname !== pageHost
}

function send(event: SheetEvent): void {
  const body = JSON.stringify(event)

  try {
    // sendBeacon survives the page being navigated away from, which is exactly
    // what a link click is. A Blob lets it carry a JSON content type.
    if (navigator.sendBeacon?.(EVENT_ENDPOINT, new Blob([body], { type: 'application/json' }))) {
      return
    }
  } catch {
    // Fall through to fetch: sendBeacon throws on some embedded webviews.
  }

  void fetch(EVENT_ENDPOINT, {
    method: 'POST',
    body,
    keepalive: true,
    headers: { 'content-type': 'application/json' },
  }).catch(() => {
    // Analytics is never allowed to surface an error to the visitor.
  })
}

/**
 * Installs the listeners for the sheet rendered at `#sheet-analytics`. The
 * element carries the handle, so the page can decide whether analytics is on
 * without the script needing server-side interpolation (Astro hoists and
 * bundles `<script>`, where template variables do not exist).
 *
 * Returns an uninstall function; the page never calls it, tests do.
 */
export function installSheetAnalytics(doc: Document = document): () => void {
  if (typeof window === 'undefined') return () => {}

  // An explicit opt-out is cheap to honour and impossible to add retroactively
  // to events already sent.
  const dnt = navigator.doNotTrack ?? (window as { doNotTrack?: string | null }).doNotTrack
  if (dnt === '1' || dnt === 'yes') return () => {}

  const handle = doc.getElementById('sheet-analytics')?.dataset.handle
  if (!handle) return () => {}

  // One event per kind per host per page load. The server dedupes per day
  // anyway; this only saves redundant requests from one page.
  const sent = new Set<string>()
  const emit = (kind: AnalyticsKind, source: string | null) => {
    const key = `${kind}:${source ?? ''}`
    if (sent.has(key)) return
    sent.add(key)
    send({ handle, kind, source })
  }

  emit('VIEW', doc.referrer || null)

  const onClick = (event: MouseEvent) => {
    const target = event.target as Element | null
    const anchor = target?.closest?.('a[href]')
    if (!anchor) return

    const href = anchor.getAttribute('href')
    if (!href) return

    const absolute = new URL(href, window.location.href).href
    if (!isOutboundHref(absolute, window.location.hostname)) return
    emit('LINK_CLICK', absolute)
  }

  doc.addEventListener('click', onClick, { capture: true, passive: true })
  return () => doc.removeEventListener('click', onClick, { capture: true })
}
