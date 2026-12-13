/**
 * Where a shared thing should go, F-137.
 *
 * The share target is a URL: Android (and any browser that honours the
 * manifest) opens `/share?title=…&text=…&url=…`. Nothing about that request is
 * known at build time, so this module is the whole decision, kept pure so it
 * can be tested without a browser and reused by the page island.
 *
 * The rules are deliberately modest: a link to a Giftro sheet opens that
 * sheet, any other link opens the link, text becomes a search, and a single
 * handle-shaped token offers to claim it. Search is always offered when there
 * is anything to search for, because a shared paragraph is usually the start
 * of looking something up rather than a place to go.
 */

import { validateHandle } from './validation/handle'

export type SharedInput = {
  title?: string | null
  text?: string | null
  url?: string | null
}

export type ShareDestination = {
  kind: 'open' | 'search' | 'claim'
  href: string
  label: string
  hint: string
}

const HTTP_URL = /https?:\/\/[^\s<>"']+/i
/** A handle as it can appear in prose: bare, or after giftro.fun/. */
const HANDLE_TOKEN = /^[a-z0-9][a-z0-9-]{2,31}$/i

function asHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  try {
    const url = new URL(raw.trim())
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/** `https://giftro.fun/niraj?x=1` → `niraj`; anything else → null. */
export function giftroHandleFromUrl(href: string): string | null {
  try {
    const url = new URL(href)
    if (url.hostname !== 'giftro.fun' && url.hostname !== 'www.giftro.fun') return null
    const [segment, ...rest] = url.pathname.split('/').filter(Boolean)
    if (!segment || rest.length > 0) return null
    return validateHandle(segment).ok ? segment.toLowerCase() : null
  } catch {
    return null
  }
}

export function shareDestinations(input: SharedInput): ShareDestination[] {
  const url = asHttpUrl(input.url) ?? asHttpUrl(input.text?.match(HTTP_URL)?.[0])
  const title = input.title?.trim() ?? ''
  const text = input.text?.trim() ?? ''

  const destinations: ShareDestination[] = []
  const seen = new Set<string>()
  const push = (destination: ShareDestination) => {
    if (seen.has(destination.href)) return
    seen.add(destination.href)
    destinations.push(destination)
  }

  if (url) {
    const handle = giftroHandleFromUrl(url)
    push(
      handle
        ? {
            kind: 'open',
            href: `/${handle}`,
            label: `OPEN @${handle}`,
            hint: 'the shared Giftro sheet',
          }
        : { kind: 'open', href: url, label: 'OPEN THE LINK', hint: url },
    )
  }

  // Search is what a shared paragraph, headline or bare handle is usually for.
  const query = [text.replace(HTTP_URL, '').trim(), title, url ?? '']
    .find((candidate) => candidate.length > 0)
    ?? ''
  if (query) {
    push({
      kind: 'search',
      href: `/app?q=${encodeURIComponent(query.slice(0, 120))}`,
      label: 'SEARCH GIFTRO',
      hint: `“${query.slice(0, 60)}${query.length > 60 ? '…' : ''}”`,
    })
  }

  // Only a share that is *just* a handle offers to claim: one word out of a
  // sentence ("whole" in "a whole sentence") is not a name anyone meant.
  const claimable = [text, title]
    .map((value) => value.replace(/^@/, ''))
    .filter((value) => value.length > 0 && !/\s/.test(value))
    .find((token) => HANDLE_TOKEN.test(token) && validateHandle(token).ok)
  if (claimable) {
    push({
      kind: 'claim',
      href: `/new?handle=${encodeURIComponent(claimable.toLowerCase())}`,
      label: `CLAIM @${claimable.toLowerCase()}`,
      hint: 'if it is still free',
    })
  }

  return destinations
}
