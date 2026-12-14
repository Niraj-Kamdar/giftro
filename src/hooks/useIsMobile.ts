// Whether this is a phone, for the wallet modal's handoff path.
//
// `useSyncExternalStore` rather than an effect setting state: matchMedia is an
// external store, the server snapshot is a fixed `false`, and this way the
// first client render agrees with the server's and nothing is set during an
// effect. The same shape as `usePrefersReducedMotion`.

import { useSyncExternalStore } from 'react'
import { isMobileUserAgent } from '../lib/wallet/deepLink'

const QUERY = '(pointer: coarse)'

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {}
  const query = window.matchMedia(QUERY)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

function getSnapshot(): boolean {
  if (typeof window === 'undefined') return false
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia(QUERY).matches
  return coarse || isMobileUserAgent(navigator.userAgent)
}

const serverSnapshot = () => false

export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, serverSnapshot)
}
