// F-146: the mail outbox, as an operator sees it.
//
// Counts and a DRAIN button. It deliberately shows no subjects, bodies or
// addresses -- this is a queue, not an inbox -- and the drain reports exactly
// what happened: sent, retried (still PENDING with backoff), failed (terminal),
// or `sender: null` when no provider is configured, in which case nothing ran.
//
// The endpoint behind this is Access-gated in the middleware.

import { useEffect, useState } from 'react'
import { AlertTriangle, Check, Loader2, Mail, Zap } from '../icons'
import { FormError, PrimaryButton } from '../forms/controls'
import { api } from '../../lib/api/client'

type QueueCounts = { pending: number; sent: number; failed: number }

type Counts = {
  notification: QueueCounts
  newsletter: QueueCounts
  subscribers: { pending: number; confirmed: number; unsubscribed: number }
}

type DrainResult = {
  sender: string | null
  sent: number
  failed: number
  retried: number
  counts: Counts
}

function Queue({
  label,
  counts,
  blurb,
}: {
  label: string
  counts: QueueCounts
  blurb: string
}) {
  return (
    <div className="cut-sm border border-white/10 bg-black/25 p-3">
      <p className="font-display text-[10px] tracking-[0.18em] text-white/70">{label}</p>
      <div className="mt-2 flex gap-4 font-data text-[10px]">
        <span className="text-banana-500">{counts.pending} pending</span>
        <span className="text-aqua-500">{counts.sent} sent</span>
        <span className="text-pink-500">{counts.failed} failed</span>
      </div>
      <p className="mt-2 font-data text-[9px] leading-relaxed text-white/35">{blurb}</p>
    </div>
  )
}

export function MailQueue() {
  const [counts, setCounts] = useState<Counts | null>(null)
  const [result, setResult] = useState<DrainResult | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>('load')

  useEffect(() => {
    let cancelled = false
    void api.get<Counts>('/api/admin/mail').then((response) => {
      if (cancelled) return
      setBusy(null)
      if (response.ok) setCounts(response.value)
      else setError(response.error.message)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const drain = async () => {
    setBusy('drain')
    setError('')
    setResult(null)
    const response = await api.post<DrainResult>('/api/admin/mail/drain', {})
    setBusy(null)
    if (!response.ok) {
      setError(response.error.message)
      return
    }
    setResult(response.value)
    setCounts(response.value.counts)
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Mail className="h-3.5 w-3.5 text-white/55" />
        <h2 className="font-display text-[11px] tracking-[0.2em] text-white/80">MAIL QUEUE</h2>
        {busy === 'load' && <Loader2 className="h-3.5 w-3.5 animate-spin text-white/40" />}
      </div>

      <p className="max-w-2xl font-data text-[10px] leading-relaxed text-white/55">
        One manual delivery pass over both outboxes. Failures back off exponentially
        and become FAILED after five attempts; rows stopped by an unverified address
        or an unconfirmed subscriber fail without retrying. Nothing here sends unless
        a provider is configured on the deployment.
      </p>

      {error && <FormError message={error} />}

      {counts && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Queue
            label="NOTIFICATION OUTBOX"
            counts={counts.notification}
            blurb="Event notices and recovery links. Recovery may go to an unverified address; nothing else does."
          />
          <Queue
            label="NEWSLETTER OUTBOX"
            counts={counts.newsletter}
            blurb="Confirmations and issues. Delivery re-checks the subscriber's status first."
          />
        </div>
      )}

      <div className="cut-sm slab flex flex-wrap items-center gap-3 p-3">
        <PrimaryButton onClick={() => void drain()} disabled={busy !== null}>
          {busy === 'drain' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Zap className="h-3.5 w-3.5" />
          )}
          DRAIN NOW
        </PrimaryButton>
        {counts && (
          <span className="font-data text-[10px] text-white/45">
            {counts.subscribers.confirmed} confirmed subscribers
          </span>
        )}
      </div>

      {result && (
        <div
          className={`cut-sm border p-3 ${
            result.sender
              ? 'border-aqua-500/30 bg-aqua-500/5'
              : 'border-banana-500/30 bg-banana-500/5'
          }`}
        >
          {result.sender ? (
            <>
              <p className="flex items-center gap-2 font-display text-[10px] tracking-[0.18em] text-aqua-500">
                <Check className="h-3 w-3" /> DRAINED VIA {result.sender.toUpperCase()}
              </p>
              <p className="mt-2 font-data text-[10px] text-white/55">
                {result.sent} sent · {result.retried} retrying · {result.failed} failed
              </p>
            </>
          ) : (
            <p className="flex items-start gap-2 font-data text-[10px] leading-relaxed text-banana-500">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
              No sender is configured, so nothing was sent and no row changed. Set
              EMAIL_PROVIDER and its binding or key first.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
