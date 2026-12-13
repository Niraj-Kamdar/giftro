// The org listing queue.
//
// One screen with one job: read what someone claims about an organisation and
// say yes or no. Everything on a row is there to answer that — who asked, how
// to reach them, what they say, and whether the handle they want belongs to
// somebody already.
//
// The rows are handed in as props by the page that already read them from D1,
// so there is no fetch on mount and no spinner. Decisions come back carrying
// the updated request and are patched in place, which keeps the queue from
// jumping around under the cursor.

import { useState } from 'react'
import { AlertTriangle, Check, Loader2, X } from '../icons'
import { api } from '../../lib/api/client'
import type { OrgRequest, OrgRequestStatus } from '../../lib/db/orgRequest'
import { Field, FormError, PrimaryButton, SecondaryButton, TextInput } from '../forms/controls'

type Filter = OrgRequestStatus | 'ALL'

const FILTERS: readonly { value: Filter; label: string }[] = [
  { value: 'PENDING', label: 'PENDING' },
  { value: 'APPROVED', label: 'APPROVED' },
  { value: 'REJECTED', label: 'REJECTED' },
  { value: 'ALL', label: 'ALL' },
]

const STATUS_CLASS: Record<OrgRequestStatus, string> = {
  PENDING: 'border-banana-500/40 bg-banana-500/10 text-banana-500',
  APPROVED: 'border-aqua-500/40 bg-aqua-500/10 text-aqua-500',
  REJECTED: 'border-white/15 bg-black/30 text-white/40',
}

export function OrgQueue({ requests: initial }: { requests: OrgRequest[] }) {
  const [requests, setRequests] = useState(initial)
  const [filter, setFilter] = useState<Filter>('PENDING')

  const shown = requests.filter((request) => filter === 'ALL' || request.status === filter)
  const pending = requests.filter((request) => request.status === 'PENDING').length

  const replace = (decided: OrgRequest) =>
    setRequests((current) =>
      current.map((request) => (request.id === decided.id ? decided : request)),
    )

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-1.5">
        {FILTERS.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => setFilter(option.value)}
            aria-pressed={filter === option.value}
            className={`cut-sm border px-3 py-1.5 font-display text-[10px] tracking-[0.18em] transition ${
              filter === option.value
                ? 'border-aqua-500/45 bg-aqua-500/12 text-aqua-500'
                : 'border-white/10 bg-black/30 text-white/45 hover:text-white/75'
            }`}
          >
            {option.label}
            {option.value === 'PENDING' && pending > 0 && ` · ${pending}`}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="cut-sm border border-white/10 bg-black/30 px-4 py-6 text-center font-data text-[11px] text-white/35">
          Nothing here.
        </p>
      ) : (
        <div className="space-y-3">
          {shown.map((request) => (
            <RequestCard key={request.id} request={request} onDecided={replace} />
          ))}
        </div>
      )}
    </div>
  )
}

function RequestCard({
  request,
  onDecided,
}: {
  request: OrgRequest
  onDecided: (request: OrgRequest) => void
}) {
  const [note, setNote] = useState('')
  const [releaseTo, setReleaseTo] = useState('')
  const [busy, setBusy] = useState<'APPROVE' | 'REJECT' | null>(null)
  const [error, setError] = useState('')
  // Kept so the error can offer the same decision again rather than making the
  // admin retype the note.
  const [lastDecision, setLastDecision] = useState<'APPROVE' | 'REJECT' | null>(null)

  const pending = request.status === 'PENDING'
  // For a decided request this is the org's own profile, which is not a
  // conflict to warn about.
  const conflict = pending ? request.claimedBy : null

  const decide = async (decision: 'APPROVE' | 'REJECT') => {
    setBusy(decision)
    setError('')
    setLastDecision(decision)

    const result = await api.post<{ request: OrgRequest }>(
      `/api/admin/org-request/${request.id}`,
      {
        decision,
        note: note.trim() || null,
        releaseTo: releaseTo.trim() || null,
      },
    )

    setBusy(null)
    if (result.ok) {
      setLastDecision(null)
      onDecided(result.value.request)
    } else {
      setError(result.error.message)
    }
  }

  return (
    <article className="cut-sm slab space-y-3 p-4">
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="font-display text-[15px] font-bold tracking-tight">
          {request.profile.displayName}
        </h2>
        <span className="font-data text-[12px] text-white/45">giftro.fun/{request.handle}</span>
        <span className="flex-1" />
        <span
          className={`cut-sm border px-2 py-0.5 font-display text-[9px] tracking-[0.18em] ${
            STATUS_CLASS[request.status]
          }`}
        >
          {request.status}
        </span>
      </header>

      <dl className="grid gap-x-4 gap-y-1.5 font-data text-[11px] sm:grid-cols-[auto_minmax(0,1fr)]">
        <dt className="text-white/30">CONTACT</dt>
        <dd className="text-white/70">{request.contact}</dd>
        <dt className="text-white/30">ASKED</dt>
        <dd className="text-white/50">{request.createdAt.slice(0, 10)}</dd>
        {request.note && (
          <>
            <dt className="text-white/30">WHY</dt>
            <dd className="leading-relaxed text-white/60">{request.note}</dd>
          </>
        )}
        {request.decisionNote && (
          <>
            <dt className="text-white/30">REASON</dt>
            <dd className="leading-relaxed text-white/60">{request.decisionNote}</dd>
          </>
        )}
      </dl>

      {conflict && (
        <div className="cut-sm space-y-3 border border-banana-500/30 bg-banana-500/5 p-3">
          <p className="flex items-start gap-2 font-data text-[11px] leading-relaxed text-banana-500">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              giftro.fun/{request.handle} is already {conflict.kind === 'ORG' ? 'an org' : 'a person'}
              , {conflict.displayName}. Approving needs somewhere for them to go.
            </span>
          </p>
          <Field label="MOVE HOLDER TO" hint="their giftro keeps everything, at a new handle">
            <TextInput
              value={releaseTo}
              onChange={setReleaseTo}
              placeholder={`${request.handle}-1`}
              maxLength={32}
            />
          </Field>
        </div>
      )}

      {pending && (
        <div className="space-y-3 border-t border-white/8 pt-3">
          <Field label="NOTE" hint="kept on the request, for whoever asks later">
            <TextInput
              value={note}
              onChange={setNote}
              placeholder="Verified from the org's X account."
              maxLength={500}
            />
          </Field>

          {error && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1">
                <FormError message={error} />
              </div>
              {lastDecision && (
                <SecondaryButton onClick={() => decide(lastDecision)} disabled={busy !== null}>
                  RETRY
                </SecondaryButton>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <PrimaryButton onClick={() => decide('APPROVE')} disabled={busy !== null}>
              {busy === 'APPROVE' ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> APPROVING
                </>
              ) : (
                <>
                  <Check className="h-3.5 w-3.5" /> APPROVE
                </>
              )}
            </PrimaryButton>
            <SecondaryButton onClick={() => decide('REJECT')} disabled={busy !== null}>
              <X className="h-3.5 w-3.5" /> REJECT
            </SecondaryButton>
          </div>
        </div>
      )}

      {request.status === 'APPROVED' && (
        <a
          href={`/${request.handle}`}
          className="inline-flex font-data text-[11px] text-aqua-500 transition hover:text-white"
        >
          giftro.fun/{request.handle} →
        </a>
      )}
    </article>
  )
}
