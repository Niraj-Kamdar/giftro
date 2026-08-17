// Debounced "is this handle valid, and if so, free" — the one code path
// behind both onboarding's step 0 and the app's search box, so a handle never
// reads as available because of a network hiccup the way the old
// probe-by-404 against /api/profile/:handle used to (any failure, including a
// 500, read as "free").

import { useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api/client'
import { type HandleRejection, validateHandle } from '../lib/validation/handle'

export type HandleCheckState =
  | { status: 'idle' }
  | { status: 'invalid'; reason: HandleRejection }
  | { status: 'checking'; handle: string }
  | { status: 'free'; handle: string }
  | { status: 'taken'; handle: string }

/**
 * The second return value lets a caller correct the cache directly — used
 * when a submit fails with HANDLE_TAKEN after someone else won the race,
 * so the UI does not keep reporting the stale "free" answer it already asked.
 */
export type HandleCheckOverride = (handle: string, available: boolean) => void

export function useHandleCheck(raw: string): [HandleCheckState, HandleCheckOverride] {
  const check = useMemo(() => validateHandle(raw), [raw])
  const [resolved, setResolved] = useState<Record<string, boolean>>({})

  useEffect(() => {
    if (!check.ok || resolved[check.handle] !== undefined) return

    const asked = check.handle
    let cancelled = false

    const timer = setTimeout(() => {
      void (async () => {
        const result = await api.get<{ available: boolean }>(
          `/api/handle/${encodeURIComponent(asked)}`,
        )
        if (!cancelled && result.ok) {
          setResolved((current) => ({ ...current, [asked]: result.value.available }))
        }
      })()
    }, 300)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [check, resolved])

  const override: HandleCheckOverride = (handle, available) =>
    setResolved((current) => ({ ...current, [handle]: available }))

  if (!check.ok) {
    return [raw.trim() ? { status: 'invalid', reason: check.reason } : { status: 'idle' }, override]
  }

  const available = resolved[check.handle]
  if (available === undefined) return [{ status: 'checking', handle: check.handle }, override]
  return [{ status: available ? 'free' : 'taken', handle: check.handle }, override]
}
