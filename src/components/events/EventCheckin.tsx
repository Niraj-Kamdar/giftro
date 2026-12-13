// The check-in action at /events/<id>/checkin?code=…
//
// Same cheap identity pattern as the RSVP island: the session cookie via
// `useSession`, no wallet stack. The code in the URL is not trusted here -- it
// is posted to the API, which compares its hash against the event's.

import { useState } from 'react'
import { useSession } from '../../hooks/useSession'
import { api } from '../../lib/api/client'
import { FormError, PrimaryButton } from '../forms/controls'
import { BadgeCheck, Check, Loader2 } from '../icons'

type Result = { checkedInAt: string; badgeId: string | null }

export function EventCheckin({
  eventId,
  eventTitle,
  code,
}: {
  eventId: string
  eventTitle: string
  code: string
}) {
  const { checked, profile } = useSession()

  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<Result | null>(null)
  const [error, setError] = useState('')

  const submit = async () => {
    setBusy(true)
    setError('')

    const result = await api.post<Result>(`/api/event/${eventId}/checkin`, { code })

    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setDone(result.value)
  }

  return (
    <div className="cut glass grain p-5 text-left">
      {!checked ? (
        <p className="flex items-center gap-1.5 font-data text-[11px] text-white/55">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> one sec…
        </p>
      ) : !profile ? (
        <p className="font-data text-[11px] leading-relaxed text-white/55">
          <a href="/app" className="text-aqua-500 hover:text-white">
            Sign in
          </a>{' '}
          with your wallet to check in. No handle yet?{' '}
          <a href="/new" className="text-aqua-500 hover:text-white">
            Claim one
          </a>
          .
        </p>
      ) : done ? (
        <div className="space-y-3">
          <p className="flex items-center gap-1.5 font-display text-[11px] tracking-[0.18em] text-aqua-500">
            <Check className="h-3.5 w-3.5" /> CHECKED IN
          </p>
          <p className="font-data text-[11px] text-white/55">
            You are on the list for {eventTitle}.
          </p>
          {done.badgeId && (
            <a
              href={`/badge/${done.badgeId}`}
              className="inline-flex items-center gap-1.5 font-data text-[11px] text-banana-500 hover:text-white"
            >
              <BadgeCheck className="h-3.5 w-3.5" /> ATTENDANCE BADGE ISSUED →
            </a>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <p className="font-data text-[11px] leading-relaxed text-white/55">
            {code
              ? 'Press to redeem the code in this link. It only works once per person.'
              : 'This link has no check-in code. Scan the QR the host shows at the door.'}
          </p>
          {error && <FormError message={error} />}
          <PrimaryButton onClick={() => void submit()} disabled={busy || code.length === 0}>
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <BadgeCheck className="h-3.5 w-3.5" />
            )}
            CHECK IN
          </PrimaryButton>
        </div>
      )}
    </div>
  )
}
