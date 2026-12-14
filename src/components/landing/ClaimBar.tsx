// The closing call to action: type a handle, go build it.
//
// It used to connect a wallet first and route on what that wallet owned. It no
// longer does, because /new asks for the wallet at its own last step — so the
// landing page ships no Privy at all, and there is exactly one place in the
// product where signing happens. Availability is checked on /new too, so a
// second debounced lookup here would only duplicate it.

import { useState, type FormEvent } from 'react'
import { ArrowRight } from '../icons'
import { HandleSuggestions } from '../onboarding/HandleSuggestions'
import { useHandleCheck } from '../../hooks/useHandleCheck'
import {
  HANDLE_MAX_LENGTH,
  HANDLE_REJECTION_MESSAGES,
  normalizeHandle,
  validateHandle,
} from '../../lib/validation/handle'

export function ClaimBar() {
  const [handle, setHandle] = useState('')
  const [touched, setTouched] = useState(false)

  const check = validateHandle(handle)
  const fieldError = touched && handle && !check.ok ? HANDLE_REJECTION_MESSAGES[check.reason] : ''
  // The same debounced checker /new uses, so a suggestion here is one somebody
  // could actually claim there. It only runs once the handle is well-formed.
  const [handleCheck] = useHandleCheck(handle)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setTouched(true)
    if (handle && !check.ok) return

    window.location.href = check.ok ? `/new?handle=${encodeURIComponent(check.handle)}` : '/new'
  }

  return (
    <form onSubmit={submit} className="w-full max-w-lg">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="flex flex-1 items-center">
          <span className="cut-sm shrink-0 border border-e-0 border-white/12 bg-black/40 px-3 py-3 font-data text-[14px] text-white/55">
            giftro.fun/
          </span>
          <input
            type="text"
            value={handle}
            onChange={(event) => setHandle(normalizeHandle(event.target.value))}
            onBlur={() => setTouched(true)}
            placeholder="your-handle"
            maxLength={HANDLE_MAX_LENGTH}
            aria-label="Choose your handle"
            className="cut-sm w-full min-w-0 border border-white/12 bg-black/40 px-3 py-3 font-data text-[14px] text-white placeholder-white/55 transition focus:border-lavender-500 focus:shadow-[0_0_0_1px_#9b5de5]"
          />
        </div>
        <button
          type="submit"
          className="cut-sm flex shrink-0 items-center justify-center gap-2 bg-gradient-to-r from-aqua-500 via-sky-500 to-lavender-500 px-5 py-3 font-display text-[11px] font-semibold tracking-[0.2em] text-black transition hover:brightness-110"
        >
          CLAIM IT <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
        </button>
      </div>
      <p className={`mt-2 font-data text-[11px] ${fieldError ? 'text-pink-500' : 'text-white/55'}`}>
        {fieldError || 'Free, and no wallet until the last step.'}
      </p>
      {handle && (handleCheck.status === 'taken' || (!check.ok && check.reason === 'RESERVED')) && (
        <div className="mt-2">
          <HandleSuggestions base={handle} onPick={setHandle} />
        </div>
      )}
    </form>
  )
}
