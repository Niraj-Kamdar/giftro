// The landing page's one job. Validates locally and hands the handle to /new,
// which is where availability is actually checked — putting a second debounced
// lookup here would duplicate that logic to save one click.

import { useState, type FormEvent } from 'react'
import { ArrowRight } from 'lucide-react'
import {
  HANDLE_MAX_LENGTH,
  HANDLE_MIN_LENGTH,
  normalizeHandle,
  validateHandle,
} from '../../lib/validation/handle'

const REASONS: Record<string, string> = {
  TOO_SHORT: `At least ${HANDLE_MIN_LENGTH} characters.`,
  TOO_LONG: `At most ${HANDLE_MAX_LENGTH} characters.`,
  CHARSET: 'Letters, numbers and hyphens only.',
  EDGE_HYPHEN: "Can't start or end with a hyphen.",
  RESERVED: 'That one is reserved.',
}

export function ClaimBar() {
  const [handle, setHandle] = useState('')
  const [touched, setTouched] = useState(false)

  const check = validateHandle(handle)
  const error = touched && handle && !check.ok ? (REASONS[check.reason] ?? 'Not usable.') : ''

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setTouched(true)
    if (!check.ok) return
    window.location.href = `/new?handle=${encodeURIComponent(check.handle)}`
  }

  return (
    <form onSubmit={submit} className="w-full max-w-lg">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="flex flex-1 items-center">
          <span className="cut-sm shrink-0 border border-r-0 border-white/12 bg-black/40 px-3 py-3 font-data text-[14px] text-white/35">
            giftro.dev/
          </span>
          <input
            type="text"
            value={handle}
            onChange={(event) => setHandle(normalizeHandle(event.target.value))}
            onBlur={() => setTouched(true)}
            placeholder="your-handle"
            maxLength={HANDLE_MAX_LENGTH}
            aria-label="Choose your handle"
            className="cut-sm w-full border border-white/12 bg-black/40 px-3 py-3 font-data text-[14px] text-white placeholder-white/25 outline-none transition focus:border-lavender-500 focus:shadow-[0_0_0_1px_#9b5de5]"
          />
        </div>
        <button
          type="submit"
          className="cut-sm flex shrink-0 items-center justify-center gap-2 bg-gradient-to-r from-aqua-500 via-sky-500 to-lavender-500 px-5 py-3 font-display text-[11px] font-semibold tracking-[0.2em] text-black transition hover:brightness-110"
        >
          CLAIM IT <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
      <p className={`mt-2 font-data text-[11px] ${error ? 'text-pink-500' : 'text-white/30'}`}>
        {error || 'Free forever. No wallet, no account, no email.'}
      </p>
    </form>
  )
}
