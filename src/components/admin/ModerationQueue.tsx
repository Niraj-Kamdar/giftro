// The moderation queue: every report, open first, with one decision each.
//
// The same shape as OrgQueue -- a filter strip and cards -- but the rows are
// fetched here rather than handed in, because /admin's page only preloads the
// org queue. One fetch of everything, filtered in the browser: the list is
// small and re-fetching on every filter click would make switching tabs feel
// like loading.
//
// A decision is final: the API is `WHERE status = 'OPEN'`, so the buttons
// disappear on the decided card instead of pretending a second click works.

import { useEffect, useState } from 'react'
import { AlertTriangle, Check, Loader2, Plus, X } from '../icons'
import { api } from '../../lib/api/client'
import type { ModerationReport } from '../../lib/db/moderation'
import {
  IMPERSONATION_OUTCOMES,
  IMPERSONATION_OUTCOME_LABELS,
  MAX_EVIDENCE_LINKS,
  REPORT_REASON_LABELS,
  type ImpersonationOutcome,
  type ReportStatus,
} from '../../lib/moderation/report'
import { Field, PrimaryButton, SecondaryButton, TextInput } from '../forms/controls'

type Filter = ReportStatus | 'ALL'

const FILTERS: readonly { value: Filter; label: string }[] = [
  { value: 'OPEN', label: 'OPEN' },
  { value: 'RESOLVED', label: 'RESOLVED' },
  { value: 'DISMISSED', label: 'DISMISSED' },
  { value: 'ALL', label: 'ALL' },
]

const STATUS_CLASS: Record<ReportStatus, string> = {
  OPEN: 'border-banana-500/40 bg-banana-500/10 text-banana-500',
  RESOLVED: 'border-aqua-500/40 bg-aqua-500/10 text-aqua-500',
  DISMISSED: 'border-white/15 bg-black/30 text-white/40',
}

export function ModerationQueue() {
  const [reports, setReports] = useState<ModerationReport[] | null>(null)
  const [filter, setFilter] = useState<Filter>('OPEN')
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    api.get<{ reports: ModerationReport[] }>('/api/admin/moderation/reports').then((result) => {
      if (cancelled) return
      if (result.ok) setReports(result.value.reports)
      else setError(result.error.message)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const replace = (decided: ModerationReport) =>
    setReports(
      (current) =>
        current?.map((report) => (report.id === decided.id ? decided : report)) ?? current,
    )

  if (error) {
    return (
      <p className="cut-sm flex items-center gap-2 border border-pink-500/35 bg-pink-500/8 px-4 py-3 font-data text-[11px] text-pink-500">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {error}
      </p>
    )
  }

  if (!reports) {
    return (
      <p className="flex items-center gap-2 font-data text-[11px] text-white/40">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
      </p>
    )
  }

  const shown = reports.filter((report) => filter === 'ALL' || report.status === filter)
  const pending = reports.filter((report) => report.status === 'OPEN').length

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
            {option.value === 'OPEN' && pending > 0 && ` · ${pending}`}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="cut-sm border border-white/10 bg-black/30 px-4 py-6 text-center font-data text-[11px] text-white/35">
          Nothing here.
        </p>
      ) : (
        <div className="space-y-3">
          {shown.map((report) => (
            <ReportCard key={report.id} report={report} onChanged={replace} />
          ))}
        </div>
      )}
    </div>
  )
}

function ReportCard({
  report,
  onChanged,
}: {
  report: ModerationReport
  onChanged: (report: ModerationReport) => void
}) {
  const [resolution, setResolution] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  // RENAME moves somebody's profile, so it takes a second click.
  const [confirmRename, setConfirmRename] = useState(false)
  const [evidenceUrl, setEvidenceUrl] = useState('')
  const [evidenceBusy, setEvidenceBusy] = useState(false)

  const open = report.status === 'OPEN'
  const impersonation = report.reason === 'IMPERSONATION'

  const decide = async (decision: 'RESOLVE' | 'DISMISS', outcome?: ImpersonationOutcome) => {
    setBusy(outcome ?? decision)
    setError('')
    const result = await api.post<ModerationReport>(`/api/admin/moderation/reports/${report.id}`, {
      decision,
      resolution: resolution.trim() || null,
      ...(outcome ? { outcome } : {}),
    })
    setBusy(null)
    if (result.ok) onChanged(result.value)
    else setError(result.error.message)
  }

  const addEvidence = async () => {
    setEvidenceBusy(true)
    setError('')
    const result = await api.post<ModerationReport>(
      `/api/admin/moderation/reports/${report.id}/evidence`,
      { url: evidenceUrl.trim() },
    )
    setEvidenceBusy(false)
    if (result.ok) {
      setEvidenceUrl('')
      onChanged(result.value)
    } else {
      setError(result.error.message)
    }
  }

  return (
    <article className="cut-sm slab space-y-3 p-4">
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="font-display text-[15px] font-bold tracking-tight">
          {report.subjectDisplayName}
        </h2>
        <a
          href={`/${report.subjectHandle}`}
          className="font-data text-[12px] text-white/45 transition hover:text-aqua-500"
        >
          giftro.fun/{report.subjectHandle}
        </a>
        <span className="flex-1" />
        <span
          className={`cut-sm border px-2 py-0.5 font-display text-[9px] tracking-[0.18em] ${STATUS_CLASS[report.status]}`}
        >
          {report.status}
        </span>
      </header>

      <dl className="grid gap-x-4 gap-y-1.5 font-data text-[11px] sm:grid-cols-[auto_minmax(0,1fr)]">
        <dt className="text-white/30">REASON</dt>
        <dd className="text-white/70">{REPORT_REASON_LABELS[report.reason]}</dd>

        <dt className="text-white/30">REPORTED BY</dt>
        <dd className="text-white/60">
          {report.reporterHandle ? (
            <a href={`/${report.reporterHandle}`} className="hover:text-white">
              {report.reporterDisplayName} · giftro.fun/{report.reporterHandle}
            </a>
          ) : (
            <span className="text-white/35">a profile that no longer exists</span>
          )}
        </dd>

        <dt className="text-white/30">WHEN</dt>
        <dd className="text-white/50">{report.createdAt.slice(0, 10)}</dd>

        {report.note && (
          <>
            <dt className="text-white/30">NOTE</dt>
            <dd className="leading-relaxed text-white/60">{report.note}</dd>
          </>
        )}

        <dt className="text-white/30">EVIDENCE</dt>
        <dd className="space-y-1">
          {report.evidence.length === 0 ? (
            <span className="text-white/35">none linked</span>
          ) : (
            report.evidence.map((url) => (
              <a
                key={url}
                href={url}
                target="_blank"
                rel="noreferrer noopener"
                className="block truncate text-aqua-500 transition hover:text-white"
              >
                {url}
              </a>
            ))
          )}
        </dd>

        {!open && (
          <>
            <dt className="text-white/30">DECIDED</dt>
            <dd className="text-white/50">
              {report.resolvedBy ?? 'unknown'} · {report.resolvedAt?.slice(0, 10) ?? ''}
            </dd>
            {report.outcome && (
              <>
                <dt className="text-white/30">REVIEW</dt>
                <dd className="text-white/60">{IMPERSONATION_OUTCOME_LABELS[report.outcome]}</dd>
              </>
            )}
            {report.resolution && (
              <>
                <dt className="text-white/30">NOTE</dt>
                <dd className="leading-relaxed text-white/60">{report.resolution}</dd>
              </>
            )}
          </>
        )}
      </dl>

      {open && (
        <div className="space-y-3 border-t border-white/8 pt-3">
          <Field
            label="EVIDENCE LINK"
            hint={`optional, http(s), up to ${MAX_EVIDENCE_LINKS} per report`}
          >
            <div className="flex items-center gap-2">
              <TextInput
                value={evidenceUrl}
                onChange={setEvidenceUrl}
                placeholder="https://x.com/…/status/…"
                maxLength={300}
              />
              <SecondaryButton
                onClick={() => void addEvidence()}
                disabled={evidenceBusy || evidenceUrl.trim().length === 0}
              >
                {evidenceBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                ADD
              </SecondaryButton>
            </div>
          </Field>

          <Field label="RESOLUTION" hint="optional, kept on the report">
            <TextInput
              value={resolution}
              onChange={setResolution}
              placeholder="Warned the owner; note removed."
              maxLength={500}
            />
          </Field>

          {error && <p className="font-data text-[10px] text-pink-500">{error}</p>}

          {impersonation ? (
            // F-130: four answers, not resolve/dismiss. RENAME is destructive
            // (it moves the reported profile), so it confirms first.
            <div className="flex flex-wrap items-center gap-2">
              {IMPERSONATION_OUTCOMES.map((outcome) => {
                const destructive = outcome === 'RENAME'
                const needsConfirm = destructive && !confirmRename
                const Button = outcome === 'DISMISS' ? SecondaryButton : PrimaryButton
                return (
                  <Button
                    key={outcome}
                    onClick={() => {
                      if (needsConfirm) {
                        setConfirmRename(true)
                        return
                      }
                      void decide(outcome === 'DISMISS' ? 'DISMISS' : 'RESOLVE', outcome)
                    }}
                    disabled={busy !== null}
                    className={
                      destructive && confirmRename ? 'border-pink-500/50 text-pink-500' : ''
                    }
                  >
                    {busy === outcome ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : destructive ? (
                      <AlertTriangle className="h-3.5 w-3.5" />
                    ) : outcome === 'DISMISS' ? (
                      <X className="h-3.5 w-3.5" />
                    ) : (
                      <Check className="h-3.5 w-3.5" />
                    )}
                    {needsConfirm
                      ? IMPERSONATION_OUTCOME_LABELS[outcome]
                      : destructive
                        ? 'CONFIRM RENAME'
                        : IMPERSONATION_OUTCOME_LABELS[outcome]}
                  </Button>
                )
              })}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <PrimaryButton onClick={() => decide('RESOLVE')} disabled={busy !== null}>
                {busy === 'RESOLVE' ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> RESOLVING
                  </>
                ) : (
                  <>
                    <Check className="h-3.5 w-3.5" /> RESOLVE
                  </>
                )}
              </PrimaryButton>
              <SecondaryButton onClick={() => decide('DISMISS')} disabled={busy !== null}>
                {busy === 'DISMISS' ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> DISMISSING
                  </>
                ) : (
                  <>
                    <X className="h-3.5 w-3.5" /> DISMISS
                  </>
                )}
              </SecondaryButton>
            </div>
          )}
        </div>
      )}
    </article>
  )
}
