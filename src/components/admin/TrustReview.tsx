// F-129 / F-133 / F-135: the trust console.
//
// Three panels, one tab, because they are the same job -- deciding who keeps a
// name, who may pay, and what we still hold -- and they share the /api/admin
// gate. Nothing here decides anything: the API re-runs every rule from fresh
// rows, and this only previews them and asks.
//
// The reclaim preview is the point of the panel: `assessReclaim` returns the
// same refusal sentence the POST would, so an admin sees why a handle is not
// eligible before pressing anything.

import { useEffect, useState } from 'react'
import { AlertTriangle, Check, Loader2, Plus, Trash2 } from '../icons'
import { api } from '../../lib/api/client'
import { RECLAIM_REASON_LABELS, type ReclaimReason } from '../../lib/moderation/reclaim'
import {
  RETENTION_DAYS,
  RETENTION_NOTES,
  type RetentionTarget,
} from '../../lib/moderation/retention'
import { Field, FormError, PrimaryButton, SecondaryButton, TextInput } from '../forms/controls'

type AssessmentView = {
  reason: ReclaimReason
  eligible: boolean
  ageDays?: number
  refusal?: string
  message?: string
}

type ReclaimPreview = {
  profile: {
    id: string
    handle: string
    displayName: string
    kind: 'USER' | 'ORG'
    ownerId: string | null
    verified: boolean
    minted: boolean
    quests: number
    updatedAt: string
  }
  assessments: AssessmentView[]
}

type SanctionsEntry = {
  address: string
  source: string
  reason: string | null
  addedBy: string | null
  addedAt: string
}

export function TrustReview() {
  return (
    <div className="space-y-6">
      <ReclaimPanel />
      <SanctionsPanel />
      <RetentionPanel />
    </div>
  )
}

/* ── Handle reclaim ────────────────────────────────────────────────────── */

function ReclaimPanel() {
  const [handle, setHandle] = useState('')
  const [preview, setPreview] = useState<ReclaimPreview | null>(null)
  const [reason, setReason] = useState<ReclaimReason | ''>('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<'CHECK' | 'RECLAIM' | null>(null)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [confirmed, setConfirmed] = useState(false)

  const check = async () => {
    setBusy('CHECK')
    setError('')
    setDone('')
    setConfirmed(false)
    const result = await api.get<ReclaimPreview>(
      `/api/admin/reclaim?handle=${encodeURIComponent(handle.trim())}`,
    )
    setBusy(null)
    if (!result.ok) {
      setPreview(null)
      setError(result.error.message)
      return
    }
    setPreview(result.value)
    setReason(result.value.assessments.find((entry) => entry.eligible)?.reason ?? '')
  }

  const reclaim = async () => {
    if (!preview || !reason) return
    if (!confirmed) {
      setConfirmed(true)
      return
    }

    setBusy('RECLAIM')
    setError('')
    const result = await api.post<{ profile: { handle: string } }>('/api/admin/reclaim', {
      handle: preview.profile.handle,
      reason,
      note: note.trim() || null,
    })
    setBusy(null)

    if (!result.ok) {
      setError(result.error.message)
      return
    }

    setDone(
      `giftro.fun/${preview.profile.handle} was reclaimed: the incumbent now lives at giftro.fun/${result.value.profile.handle}, and the old handle is free.`,
    )
    setPreview(null)
    setReason('')
    setNote('')
    setConfirmed(false)
  }

  return (
    <section className="cut-sm slab space-y-3 p-4">
      <h2 className="font-display text-[11px] font-semibold tracking-[0.28em] text-white/85">
        RECLAIM A HANDLE
      </h2>
      <p className="font-data text-[10px] leading-relaxed text-white/45">
        Renames the holder to a generated alias and frees the handle. Nothing is deleted.
      </p>

      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[14rem] flex-1">
          <Field label="HANDLE">
            <TextInput
              value={handle}
              onChange={setHandle}
              placeholder="squatted-name"
              maxLength={32}
            />
          </Field>
        </div>
        <SecondaryButton onClick={() => void check()} disabled={busy !== null || !handle.trim()}>
          {busy === 'CHECK' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          CHECK
        </SecondaryButton>
      </div>

      {error && <FormError message={error} />}
      {done && (
        <p className="cut-sm flex items-start gap-2 border border-aqua-500/35 bg-aqua-500/8 px-3 py-2 font-data text-[11px] leading-relaxed text-aqua-500">
          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {done}
        </p>
      )}

      {preview && (
        <div className="space-y-3 border-t border-white/8 pt-3">
          <p className="font-data text-[11px] text-white/55">
            <a href={`/${preview.profile.handle}`} className="text-aqua-500 hover:text-white">
              giftro.fun/{preview.profile.handle}
            </a>{' '}
            · {preview.profile.displayName} · {preview.profile.kind} ·{' '}
            {preview.profile.ownerId ? 'owned' : 'ownerless'} · {preview.profile.quests} quests
            {preview.profile.verified ? ' · VERIFIED' : ''}
            {preview.profile.minted ? ' · MINTED' : ''}
          </p>

          <div className="space-y-1.5">
            {preview.assessments.map((entry) => (
              <button
                key={entry.reason}
                type="button"
                disabled={!entry.eligible}
                onClick={() => {
                  setReason(entry.reason)
                  setConfirmed(false)
                }}
                className={`cut-sm flex w-full items-start gap-2 border px-3 py-2 text-left font-data text-[11px] transition disabled:cursor-not-allowed ${
                  reason === entry.reason
                    ? 'border-aqua-500/45 bg-aqua-500/10 text-aqua-500'
                    : entry.eligible
                      ? 'border-white/10 bg-black/30 text-white/60 hover:text-white'
                      : 'border-white/5 bg-black/20 text-white/30'
                }`}
              >
                {entry.eligible ? (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                )}
                <span>
                  <span className="block">
                    {RECLAIM_REASON_LABELS[entry.reason]}
                    {entry.eligible ? ` · ${entry.ageDays} days quiet` : ''}
                  </span>
                  {!entry.eligible && (
                    <span className="mt-0.5 block leading-relaxed text-white/35">
                      {entry.message}
                    </span>
                  )}
                </span>
              </button>
            ))}
          </div>

          <Field label="NOTE" hint="optional, kept in the reclaim ledger">
            <TextInput
              value={note}
              onChange={setNote}
              maxLength={500}
              placeholder="Handle reported by the real @acme; incumbent has no quests."
            />
          </Field>

          <PrimaryButton
            onClick={() => void reclaim()}
            disabled={busy !== null || !reason}
            className={confirmed ? 'border-pink-500/50 text-pink-500' : ''}
          >
            {busy === 'RECLAIM' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5" />
            )}
            {confirmed ? 'CONFIRM RECLAIM' : 'RECLAIM'}
          </PrimaryButton>
        </div>
      )}
    </section>
  )
}

/* ── Sanctions list ────────────────────────────────────────────────────── */

function SanctionsPanel() {
  const [entries, setEntries] = useState<SanctionsEntry[] | null>(null)
  const [address, setAddress] = useState('')
  const [source, setSource] = useState('MANUAL')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = async () => {
    const result = await api.get<{ entries: SanctionsEntry[] }>('/api/admin/sanctions')
    if (result.ok) setEntries(result.value.entries)
    else setError(result.error.message)
  }

  // Fetched inline rather than through `load()`: a function that sets state is
  // flagged inside an effect, and the cancelled flag matters more here anyway.
  useEffect(() => {
    let cancelled = false
    api.get<{ entries: SanctionsEntry[] }>('/api/admin/sanctions').then((result) => {
      if (cancelled) return
      if (result.ok) setEntries(result.value.entries)
      else setError(result.error.message)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const add = async () => {
    setBusy(true)
    setError('')
    const result = await api.post<SanctionsEntry>('/api/admin/sanctions', {
      address: address.trim(),
      source: source.trim(),
      reason: reason.trim() || null,
    })
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setAddress('')
    setReason('')
    await load()
  }

  const remove = async (entry: SanctionsEntry) => {
    setBusy(true)
    setError('')
    const result = await api.delete<undefined>(
      `/api/admin/sanctions/${encodeURIComponent(entry.address)}`,
    )
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setEntries((current) => current?.filter((row) => row.address !== entry.address) ?? current)
  }

  return (
    <section className="cut-sm slab space-y-3 p-4">
      <h2 className="font-display text-[11px] font-semibold tracking-[0.28em] text-white/85">
        SANCTIONS LIST
      </h2>
      <p className="font-data text-[10px] leading-relaxed text-white/45">
        Checked at the mint/payment boundary. The list failing to load blocks the payment (fail
        closed). Empty is the shipped state; import designations with the documented operator step.
      </p>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="ADDRESS">
          <TextInput value={address} onChange={setAddress} maxLength={64} placeholder="base58" />
        </Field>
        <Field label="SOURCE">
          <TextInput value={source} onChange={setSource} maxLength={100} placeholder="OFAC SDN" />
        </Field>
        <Field label="REASON" hint="optional">
          <TextInput value={reason} onChange={setReason} maxLength={500} />
        </Field>
      </div>

      {error && <FormError message={error} />}

      <PrimaryButton
        onClick={() => void add()}
        disabled={busy || !address.trim() || !source.trim()}
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
        ADD TO LIST
      </PrimaryButton>

      {entries === null ? (
        <p className="flex items-center gap-2 font-data text-[11px] text-white/40">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
        </p>
      ) : entries.length === 0 ? (
        <p className="cut-sm border border-white/10 bg-black/30 px-4 py-4 text-center font-data text-[11px] text-white/35">
          The list is empty. Nothing is blocked.
        </p>
      ) : (
        <div className="divide-y divide-white/6 border-t border-white/8">
          {entries.map((entry) => (
            <div key={entry.address} className="flex items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate font-data text-[11px] text-white/70">{entry.address}</p>
                <p className="truncate font-data text-[10px] text-white/35">
                  {entry.source}
                  {entry.reason ? ` · ${entry.reason}` : ''}
                  {entry.addedBy ? ` · ${entry.addedBy}` : ''}
                </p>
              </div>
              <button
                type="button"
                aria-label={`Remove ${entry.address}`}
                disabled={busy}
                onClick={() => void remove(entry)}
                className="flex h-9 w-9 items-center justify-center text-white/35 transition hover:text-pink-500 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

/* ── Retention ─────────────────────────────────────────────────────────── */

function RetentionPanel() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [swept, setSwept] = useState<Record<string, number> | null>(null)

  const sweep = async () => {
    setBusy(true)
    setError('')
    const result = await api.post<{ swept: Record<string, number> }>('/api/admin/retention', {})
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setSwept(result.value.swept)
  }

  return (
    <section className="cut-sm slab space-y-3 p-4">
      <h2 className="font-display text-[11px] font-semibold tracking-[0.28em] text-white/85">
        RETENTION
      </h2>
      <p className="font-data text-[10px] leading-relaxed text-white/45">
        The sweep deletes rows past these periods. It never touches reports, decisions or anything
        on-chain. docs/retention.md is the full account.
      </p>

      <dl className="grid gap-x-4 gap-y-1 font-data text-[11px] sm:grid-cols-[auto_auto_minmax(0,1fr)]">
        {(Object.keys(RETENTION_DAYS) as RetentionTarget[]).map((target) => (
          <div key={target} className="contents">
            <dt className="text-white/30">{target}</dt>
            <dd className="text-white/60">{RETENTION_DAYS[target]}d</dd>
            <dd className="text-white/40">{RETENTION_NOTES[target]}</dd>
          </div>
        ))}
      </dl>

      {error && <FormError message={error} />}

      <div className="flex flex-wrap items-center gap-2">
        <SecondaryButton onClick={() => void sweep()} disabled={busy}>
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Trash2 className="h-3.5 w-3.5" />
          )}
          RUN SWEEP
        </SecondaryButton>
        {swept && (
          <span className="font-data text-[10px] text-white/45">
            {Object.entries(swept)
              .map(([target, count]) => `${target}: ${count}`)
              .join(' · ')}
          </span>
        )}
      </div>
    </section>
  )
}
