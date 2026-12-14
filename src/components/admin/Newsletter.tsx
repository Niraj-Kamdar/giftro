// F-049 / F-110: compose the newsletter.
//
// Counts and issue history only -- the audience is never listed here, let alone
// returned by the API. Queuing writes one outbox row per CONFIRMED subscriber,
// each with its own unsubscribe link, and nothing is delivered until the mail
// queue is drained with a configured sender.
//
// The endpoints behind this are Access-gated in the middleware; this component
// authenticates nothing itself.

import { useEffect, useState } from 'react'
import { Check, Loader2, Mail } from '../icons'
import { Field, FormError, PrimaryButton, TextArea, TextInput } from '../forms/controls'
import { api } from '../../lib/api/client'

type Audience = { pending: number; confirmed: number; unsubscribed: number }

type Issue = {
  id: string
  subject: string
  createdBy: string | null
  createdAt: string
  queued: number
}

type Summary = { audience: Audience; issues: Issue[] }

const day = (iso: string): string => iso.slice(0, 10)

function Stat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="cut-sm border border-white/10 bg-black/25 px-3 py-2">
      <div className={`font-display text-xl font-bold ${tone}`}>{value}</div>
      <div className="font-data text-[9px] tracking-[0.16em] text-white/45">{label}</div>
    </div>
  )
}

export function Newsletter() {
  const [summary, setSummary] = useState<Summary | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>('load')

  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [queued, setQueued] = useState<number | null>(null)

  useEffect(() => {
    let cancelled = false
    void api.get<Summary>('/api/admin/newsletter').then((result) => {
      if (cancelled) return
      setBusy(null)
      if (result.ok) setSummary(result.value)
      else setError(result.error.message)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const compose = async () => {
    setBusy('compose')
    setError('')
    setQueued(null)
    const result = await api.post<{ queued: number; recipients: number }>(
      '/api/admin/newsletter',
      { subject: subject.trim(), body: body.trim() },
    )
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setQueued(result.value.queued)
    setSubject('')
    setBody('')
    const refreshed = await api.get<Summary>('/api/admin/newsletter')
    if (refreshed.ok) setSummary(refreshed.value)
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Mail className="h-3.5 w-3.5 text-white/55" />
        <h2 className="font-display text-[11px] tracking-[0.2em] text-white/80">NEWSLETTER</h2>
        {busy === 'load' && <Loader2 className="h-3.5 w-3.5 animate-spin text-white/40" />}
      </div>

      <p className="max-w-2xl font-data text-[10px] leading-relaxed text-white/55">
        Only CONFIRMED addresses receive an issue. Queuing writes one message per
        subscriber into the mail outbox; delivery happens on the MAIL QUEUE tab and
        needs a configured sender. Every message carries its recipient&apos;s own
        unsubscribe link, and the list is never shown here.
      </p>

      {error && <FormError message={error} />}

      {summary && (
        <div className="grid grid-cols-3 gap-2">
          <Stat label="CONFIRMED" value={summary.audience.confirmed} tone="text-aqua-500" />
          <Stat label="PENDING" value={summary.audience.pending} tone="text-banana-500" />
          <Stat label="UNSUBSCRIBED" value={summary.audience.unsubscribed} tone="text-white/35" />
        </div>
      )}

      <div className="cut-sm slab space-y-3 p-3">
        <Field label="SUBJECT">
          <TextInput
            value={subject}
            onChange={setSubject}
            placeholder="This week on Giftro"
            maxLength={160}
          />
        </Field>
        <Field label="BODY" hint="plain text; the unsubscribe footer is added per recipient">
          <TextArea value={body} onChange={setBody} rows={8} maxLength={20000} />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <PrimaryButton
            onClick={() => void compose()}
            disabled={busy !== null || !subject.trim() || !body.trim()}
          >
            {busy === 'compose' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Mail className="h-3.5 w-3.5" />
            )}
            QUEUE ISSUE
          </PrimaryButton>
          {queued !== null && (
            <span className="flex items-center gap-1.5 font-data text-[10px] text-aqua-500">
              <Check className="h-3 w-3" /> {queued} message{queued === 1 ? '' : 's'} queued
            </span>
          )}
        </div>
      </div>

      {summary && summary.issues.length > 0 && (
        <div className="cut-sm slab p-3">
          <p className="font-display text-[10px] tracking-[0.18em] text-white/55">PAST ISSUES</p>
          <ul className="mt-2 divide-y divide-white/8">
            {summary.issues.map((issue) => (
              <li key={issue.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="min-w-0 flex-1 truncate font-data text-[11px] text-white/70">
                  {issue.subject}
                </span>
                <span className="font-data text-[10px] text-white/35">
                  {issue.queued} queued · {day(issue.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
