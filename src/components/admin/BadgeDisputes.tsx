// F-132: the dispute queue.
//
// Reached from /admin, which sits behind Cloudflare Access; every request goes
// to /api/admin/*, which the middleware gates too. This component decides
// nothing -- it only asks -- and the actor recorded on a decision is the
// Access identity the middleware verified, never anything typed here.
//
// Two actions, because a dispute can start from either side: the recipient
// appeals (the badge detail page), or an admin spots a bad claim while looking
// at something else. Clearing is only meaningful on an open one.

import { useEffect, useState } from 'react'
import { AlertTriangle, Check, Loader2, Plus } from '../icons'
import { api } from '../../lib/api/client'
import type { BadgeDisputeRow, BadgeDisputeStatus } from '../../lib/db/badge'
import { Field, FormError, PrimaryButton, SecondaryButton, TextInput } from '../forms/controls'

type Filter = BadgeDisputeStatus | 'ALL'

// NONE is deliberately absent: it is every badge ever issued, which is a
// profile table, not a dispute queue. The API still accepts it.
const FILTERS: readonly Filter[] = ['OPEN', 'CLEARED', 'ALL']

const STATUS_CLASS: Record<BadgeDisputeStatus, string> = {
  OPEN: 'border-pink-500/40 bg-pink-500/10 text-pink-500',
  CLEARED: 'border-aqua-500/40 bg-aqua-500/10 text-aqua-500',
  NONE: 'border-white/15 bg-black/30 text-white/40',
}

function shortWallet(wallet: string | null): string {
  if (!wallet) return '—'
  return `${wallet.slice(0, 4)}…${wallet.slice(-4)}`
}

export function BadgeDisputes() {
  const [rows, setRows] = useState<BadgeDisputeRow[] | null>(null)
  const [filter, setFilter] = useState<Filter>('OPEN')
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      const query = filter === 'ALL' ? '' : `?status=${filter}`
      const result = await api.get<{ disputes: BadgeDisputeRow[] }>(
        `/api/admin/badge-disputes${query}`,
      )
      if (cancelled) return
      if (!result.ok) {
        setError(result.error.message)
        return
      }
      setError('')
      setRows(result.value.disputes)
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [filter, reloadKey])

  const replace = (row: BadgeDisputeRow) =>
    setRows((current) => current?.map((item) => (item.id === row.id ? row : item)) ?? current)

  return (
    <div className="space-y-5">
      <FlagPanel onFlagged={() => setReloadKey((key) => key + 1)} />

      <div className="flex flex-wrap items-center gap-1.5">
        {FILTERS.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setFilter(option)}
            aria-pressed={filter === option}
            className={`cut-sm border px-3 py-1.5 font-display text-[10px] tracking-[0.18em] transition ${
              filter === option
                ? 'border-aqua-500/45 bg-aqua-500/12 text-aqua-500'
                : 'border-white/10 bg-black/30 text-white/45 hover:text-white/75'
            }`}
          >
            {option}
          </button>
        ))}
      </div>

      {error && <FormError message={error} />}

      {!rows ? (
        <p className="flex items-center gap-2 font-data text-[11px] text-white/40">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
        </p>
      ) : rows.length === 0 ? (
        <p className="cut-sm border border-white/10 bg-black/30 px-4 py-6 text-center font-data text-[11px] text-white/35">
          Nothing here.
        </p>
      ) : (
        <div className="space-y-3">
          {rows.map((row) => (
            <DisputeCard key={row.id} row={row} onDecided={replace} />
          ))}
        </div>
      )}
    </div>
  )
}

/** The admin-initiated half: flag a badge nobody has appealed yet. */
function FlagPanel({ onFlagged }: { onFlagged: () => void }) {
  const [badgeId, setBadgeId] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const flag = async () => {
    setBusy(true)
    setError('')
    const result = await api.post(`/api/admin/badge-disputes/${badgeId.trim()}`, {
      decision: 'MARK_DISPUTED',
      reason: reason.trim() || null,
    })
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setBadgeId('')
    setReason('')
    onFlagged()
  }

  return (
    <div className="cut-sm slab space-y-3 p-4">
      <h2 className="font-display text-[11px] font-semibold tracking-[0.28em] text-white/85">
        FLAG A BADGE
      </h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="BADGE ID">
          <TextInput value={badgeId} onChange={setBadgeId} maxLength={64} placeholder="uuid" />
        </Field>
        <Field label="REASON" hint="optional, admin-only">
          <TextInput
            value={reason}
            onChange={setReason}
            maxLength={1000}
            placeholder="Recipient reports it was not meant for them."
          />
        </Field>
      </div>
      {error && <FormError message={error} />}
      <PrimaryButton onClick={() => void flag()} disabled={busy || badgeId.trim().length === 0}>
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
        MARK DISPUTED
      </PrimaryButton>
    </div>
  )
}

function DisputeCard({
  row,
  onDecided,
}: {
  row: BadgeDisputeRow
  onDecided: (row: BadgeDisputeRow) => void
}) {
  const [resolution, setResolution] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const open = row.disputeStatus === 'OPEN'

  const clear = async () => {
    setBusy(true)
    setError('')
    const result = await api.post<{ id: string; disputeStatus: BadgeDisputeStatus }>(
      `/api/admin/badge-disputes/${row.id}`,
      { decision: 'CLEAR', resolution: resolution.trim() || null },
    )
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    onDecided({
      ...row,
      disputeStatus: result.value.disputeStatus,
      disputeResolution: resolution.trim() || null,
    })
  }

  return (
    <article className="cut-sm slab space-y-3 p-4">
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="font-display text-[15px] font-bold tracking-tight">{row.templateName}</h2>
        <span className="font-data text-[11px] text-white/45">
          @{row.issuerHandle} → {row.recipientHandle ? `@${row.recipientHandle}` : shortWallet(row.recipientWallet)}
        </span>
        <span className="flex-1" />
        <span
          className={`cut-sm border px-2 py-0.5 font-display text-[9px] tracking-[0.18em] ${STATUS_CLASS[row.disputeStatus]}`}
        >
          {row.disputeStatus}
        </span>
      </header>

      <dl className="grid gap-x-4 gap-y-1.5 font-data text-[11px] sm:grid-cols-[auto_minmax(0,1fr)]">
        <dt className="text-white/30">BADGE</dt>
        <dd className="break-all text-white/60">{row.id}</dd>

        <dt className="text-white/30">MINT</dt>
        <dd className="break-all text-white/60">{row.mintAddress ?? 'off-chain'}</dd>

        <dt className="text-white/30">APPEAL</dt>
        <dd className="leading-relaxed text-white/70">{row.disputeReason ?? '—'}</dd>

        {row.disputedAt && (
          <>
            <dt className="text-white/30">OPENED</dt>
            <dd className="text-white/50">{row.disputedAt.slice(0, 10)}</dd>
          </>
        )}

        {!open && row.disputeResolvedAt && (
          <>
            <dt className="text-white/30">DECIDED</dt>
            <dd className="text-white/50">
              {row.disputeResolvedBy ?? 'unknown'} · {row.disputeResolvedAt.slice(0, 10)}
            </dd>
            <dt className="text-white/30">OUTCOME</dt>
            <dd className="leading-relaxed text-white/60">{row.disputeResolution ?? '—'}</dd>
          </>
        )}
      </dl>

      {open && (
        <div className="space-y-3 border-t border-white/8 pt-3">
          <Field label="RESOLUTION" hint="optional, kept on the badge">
            <TextInput
              value={resolution}
              onChange={setResolution}
              maxLength={1000}
              placeholder="Checked with the issuer; the claim stands."
            />
          </Field>
          {error && <FormError message={error} />}
          <SecondaryButton onClick={() => void clear()} disabled={busy}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
            CLEAR DISPUTE
          </SecondaryButton>
        </div>
      )}

      {!open && (
        <p className="flex items-center gap-1.5 font-data text-[9px] text-white/35">
          <AlertTriangle className="h-3 w-3" /> On-chain badges cannot be revoked; clearing only
          changes the flag.
        </p>
      )}
    </article>
  )
}
