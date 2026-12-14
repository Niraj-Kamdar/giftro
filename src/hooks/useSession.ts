// Who is signed in, according to the session cookie alone.
//
// This is deliberately cheaper than `useWalletSession`: it is one GET against
// `/api/auth/session` and no wallet stack at all. A public sheet needs the
// answer twice over — once for the account button in its header, once for
// `useIsOwner` — and every visitor pays for it, so it must not drag Privy and
// the wallet adapter along with it.
//
// One store rather than a hook-per-component, for two reasons. The fetch is
// shared, so a sheet asks once instead of once per caller. And signing in from
// the header has to move the edit affordances further down the page, which
// only works if both read the same answer.

import { useSyncExternalStore } from 'react'
import { api, onUnauthorized } from '../lib/api/client'
import type { Profile } from '../lib/db/profile'

export type SessionState = {
  /** False until the first check resolves — not "signed out". */
  checked: boolean
  /** The authenticated wallet address, or `null` when signed out. */
  address: string | null
  /** The profile this wallet owns, if it owns one. */
  profile: Profile | null
  /**
   * The cookie was still believed to be valid and a request came back 401.
   * Distinct from never having signed in: this is "you were signed in and the
   * session ended underneath you", which is the only case worth prompting a
   * reconnect for.
   */
  expired: boolean
}

const UNCHECKED: SessionState = {
  checked: false,
  address: null,
  profile: null,
  expired: false,
}

const signedOut = (expired = false): SessionState => ({
  checked: true,
  address: null,
  profile: null,
  expired,
})

let state: SessionState = UNCHECKED
let inFlight: Promise<SessionState> | null = null
let stopWatchingUnauthorized: (() => void) | null = null
const listeners = new Set<() => void>()

function publish(next: SessionState): SessionState {
  state = next
  for (const listener of listeners) listener()
  return next
}

/**
 * A 401 while the store still names a wallet means the cookie is gone, not that
 * the person signed out. Dropping the stale address is what lets the UI offer
 * CONNECT again; `expired` is what lets it say why.
 */
function markExpired(): void {
  if (state.address === null) return
  publish(signedOut(true))
}

/** Re-asks the server and tells every `useSession` about the answer. */
export function refreshSession(): Promise<SessionState> {
  const previous = state
  inFlight = (async () => {
    const result = await api.get<{ address: string; profile: Profile | null }>('/api/auth/session')
    return publish(
      result.ok
        ? {
            checked: true,
            address: result.value.address,
            profile: result.value.profile ?? null,
            expired: false,
          }
        : // A 401 on the probe itself is the same expiry, and the request that
          // noticed may have been this one rather than a write.
          signedOut(result.error.status === 401 && previous.address !== null),
    )
  })().finally(() => {
    inFlight = null
  })

  return inFlight
}

/** Signing out is known locally — there is nothing to go and ask. */
export function clearSession(): void {
  publish(signedOut(false))
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (!stopWatchingUnauthorized) stopWatchingUnauthorized = onUnauthorized(markExpired)
  if (state === UNCHECKED && !inFlight) void refreshSession()
  return () => {
    listeners.delete(listener)
    // The last consumer leaving is the only time the shared watch can stop.
    if (listeners.size === 0) {
      stopWatchingUnauthorized?.()
      stopWatchingUnauthorized = null
    }
  }
}

function getSnapshot(): SessionState {
  return state
}

/** Server-rendered markup is always the unchecked state — see `Sheet`. */
function getServerSnapshot(): SessionState {
  return UNCHECKED
}

export function useSession(): SessionState {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}
