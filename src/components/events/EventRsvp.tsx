// The RSVP buttons on a public event page.
//
// Deliberately does NOT mount WalletProvider: `useSession` reads the session
// cookie, and signing in happens at /app. This island only needs to know
// whether somebody already is, and to post their answer.

import { useState } from 'react'
import { useSession } from '../../hooks/useSession'
import { api } from '../../lib/api/client'
import { EVENT_RSVP_STATUSES, type EventRsvpStatus } from '../../lib/validation/event'
import { FormError } from '../forms/controls'
import { Check, Loader2 } from '../icons'

type Counts = { going: number; maybe: number; checkedIn: number }

const ACTIVE: Record<EventRsvpStatus, string> = {
  GOING: 'border-aqua-500/45 bg-aqua-500/12 text-aqua-500',
  MAYBE: 'border-banana-500/45 bg-banana-500/12 text-banana-500',
  CANCELLED: 'border-pink-500/45 bg-pink-500/12 text-pink-500',
}

export function EventRsvp({
  eventId,
  initialStatus,
  initialCounts,
}: {
  eventId: string
  initialStatus: EventRsvpStatus | null
  initialCounts: Counts
}) {
  const { checked, profile } = useSession()

  const [status, setStatus] = useState<EventRsvpStatus | null>(initialStatus)
  const [counts, setCounts] = useState<Counts>(initialCounts)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const rsvp = async (next: EventRsvpStatus) => {
    setBusy(true)
    setError('')

    const result = await api.post<{
      status: EventRsvpStatus
      counts: { going: number; maybe: number; cancelled: number; checkedIn: number }
    }>(`/api/event/${eventId}/rsvp`, { status: next })

    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setStatus(result.value.status)
    setCounts({
      going: result.value.counts.going,
      maybe: result.value.counts.maybe,
      checkedIn: result.value.counts.checkedIn,
    })
  }

  return (
    <div className="cut glass grain p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-[11px] tracking-[0.2em] text-white/70">RSVP</h2>
        <p className="font-data text-[10px] text-white/45">
          {counts.going} going · {counts.maybe} maybe · {counts.checkedIn} checked in
        </p>
      </div>

      {!checked ? (
        <p className="mt-4 flex items-center gap-1.5 font-data text-[11px] text-white/55">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> one sec…
        </p>
      ) : !profile ? (
        <p className="mt-4 font-data text-[11px] leading-relaxed text-white/55">
          <a href="/app" className="text-aqua-500 hover:text-white">
            Sign in
          </a>{' '}
          with your wallet to RSVP. No handle yet?{' '}
          <a href="/new" className="text-aqua-500 hover:text-white">
            Claim one
          </a>
          .
        </p>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap gap-1.5">
            {EVENT_RSVP_STATUSES.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => void rsvp(option)}
                disabled={busy}
                aria-pressed={status === option}
                className={`cut-sm border px-3 py-1.5 font-display text-[10px] tracking-[0.16em] transition disabled:opacity-50 ${
                  status === option
                    ? ACTIVE[option]
                    : 'border-white/10 bg-black/30 text-white/55 hover:border-white/20 hover:text-white/75'
                }`}
              >
                {option}
              </button>
            ))}
          </div>

          {status && (
            <p className="mt-3 flex items-center gap-1.5 font-data text-[10px] text-aqua-500">
              <Check className="h-3 w-3" /> You are marked {status}.
            </p>
          )}
          {error && (
            <div className="mt-3">
              <FormError message={error} />
            </div>
          )}
        </>
      )}
    </div>
  )
}
