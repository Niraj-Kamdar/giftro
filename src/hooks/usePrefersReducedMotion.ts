// Whether the visitor asked the OS for less motion.
//
// `useSyncExternalStore` rather than state-in-an-effect: the media query is an
// external store, and reading it during render is what makes the first client
// render agree with the server. `matchMedia` does not exist during SSR, so the
// server snapshot is the safe default (`false`) and only the client ever
// subscribes to changes.
//
// This is the JS half of the preference, for animation that CSS cannot reach:
// the banner canvas steps a painter on a timer and the Scramble effect swaps
// glyphs on an interval. The CSS half lives in index.css.

import { useSyncExternalStore } from 'react'

const QUERY = '(prefers-reduced-motion: reduce)'

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {}

  const query = window.matchMedia(QUERY)
  // Safari below 14 only has the deprecated listener API. Both are cheap.
  if (query.addEventListener) {
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }
  query.addListener(onChange)
  return () => query.removeListener(onChange)
}

function getSnapshot(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia(QUERY).matches
}

/** Server render cannot know, and the default is "motion is fine". */
function getServerSnapshot(): boolean {
  return false
}

export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}
