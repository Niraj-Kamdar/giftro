// "That one is taken" followed by a few that are not.
//
// Shared by the two places a handle is typed -- onboarding's first step and
// the landing claim bar -- so the suggestion list cannot drift between them.
// Validity is decided by `suggestHandleCandidates`; free-ness is asked of the
// same `/api/handle/:handle` endpoint the form itself uses, one request per
// candidate, so a suggestion is never offered on the strength of a guess.

import { useEffect, useMemo, useState } from 'react'
import { Check, Loader2 } from '../icons'
import { api } from '../../lib/api/client'
import { suggestHandleCandidates } from '../../lib/onboarding/handleSuggestions'

type Availability = { available: boolean; valid: boolean }

export function HandleSuggestions({
  base,
  onPick,
}: {
  /** The handle that was refused. */
  base: string
  onPick: (handle: string) => void
}) {
  const candidates = useMemo(() => suggestHandleCandidates(base), [base])
  const key = candidates.join('|')
  // Keyed rather than reset in an effect: a result for an older candidate list
  // is simply not this list's answer, so there is no stale window to clear.
  const [checked, setChecked] = useState<{ key: string; available: string[] } | null>(null)

  useEffect(() => {
    if (candidates.length === 0) return

    let cancelled = false

    void Promise.all(
      candidates.map(async (candidate) => {
        const result = await api.get<Availability>(
          `/api/handle/${encodeURIComponent(candidate)}`,
        )
        return result.ok && result.value.valid && result.value.available ? candidate : null
      }),
    ).then((results) => {
      if (cancelled) return
      setChecked({
        key,
        available: results.filter((entry): entry is string => entry !== null),
      })
    })

    return () => {
      cancelled = true
    }
  }, [candidates, key])

  if (candidates.length === 0) return null

  const available = checked?.key === key ? checked.available : null

  if (available === null) {
    return (
      <p className="flex items-center gap-1.5 font-data text-[10px] text-white/55">
        <Loader2 className="h-3 w-3 animate-spin" /> looking for a free variant…
      </p>
    )
  }

  if (available.length === 0) {
    return (
      <p className="font-data text-[10px] leading-relaxed text-white/55">
        The close variants are taken too. Try a different word.
      </p>
    )
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="font-data text-[10px] text-white/55">TRY:</span>
      {available.map((handle) => (
        <button
          key={handle}
          type="button"
          onClick={() => onPick(handle)}
          className="cut-sm inline-flex min-h-8 items-center gap-1 border border-aqua-500/35 bg-aqua-500/8 px-2 py-1 font-data text-[11px] text-aqua-500 transition hover:border-aqua-500/60 hover:text-white"
        >
          <Check className="h-3 w-3" /> {handle}
        </button>
      ))}
    </div>
  )
}
