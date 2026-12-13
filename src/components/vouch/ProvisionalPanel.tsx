// What is visible but not settled: vesting Aura and resolved movements still
// inside their contest window.
//
// This is the panel the design's "nobody can contest what they can't see"
// principle turns into pixels. Bought Aura is never styled like earned Aura:
// it carries PROVISIONAL and a date, and a resolved cycle shows its delta with
// a CONTEST action while the window is open.

import { useState } from 'react'
import { api } from '../../lib/api/client'
import { SecondaryButton } from '../forms/controls'
import { AlertTriangle, CalendarDays, Loader2, Zap } from '../icons'
import type { ContestableMove, ContestView, VestingView } from './types'

const date = (iso: string) => iso.slice(0, 10)

const daysUntil = (iso: string): number =>
  Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000))

export function ProvisionalPanel({
  vesting,
  contestable,
  contests,
  onChanged,
}: {
  vesting: VestingView[]
  contestable: ContestableMove[]
  contests: ContestView[]
  onChanged: () => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')

  const contest = async (cycleId: string) => {
    setBusy(cycleId)
    setError('')
    setNote('')
    const result = await api.post<{ delta: number }>('/api/vouch/contest', { cycleId })
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setNote(
      `Contest filed on a ${result.value.delta > 0 ? '+' : ''}${result.value.delta} movement.`,
    )
    onChanged()
  }

  const provisional = vesting.reduce((sum, row) => sum + row.provisional, 0)
  const open = contestable.filter((row) => row.contestStatus === null)

  return (
    <div className="space-y-4">
      <div className="flex items-baseline gap-3">
        <h2 className="font-display text-[12px] tracking-[0.2em] text-white/60">PROVISIONAL</h2>
        <span className="font-data text-[11px] text-banana-500">
          {provisional > 0 ? `+${provisional} AURA VESTING` : 'nothing is provisional right now'}
        </span>
      </div>

      {vesting.length === 0 && contestable.length === 0 && (
        <p className="cut-sm border border-white/10 bg-black/30 px-4 py-4 font-data text-[11px] text-white/35">
          Bought Aura appears here until it vests, and a resolved cycle appears until its contest
          window closes.
        </p>
      )}

      {vesting.map((row) => (
        <article key={row.id} className="cut-sm slab space-y-1.5 p-4">
          <header className="flex flex-wrap items-baseline gap-2">
            <span className="cut-sm border border-banana-500/40 bg-banana-500/10 px-2 py-0.5 font-display text-[9px] tracking-[0.18em] text-banana-500">
              PROVISIONAL
            </span>
            <span className="font-display text-[14px] font-bold">+{row.provisional} AURA</span>
            <span className="flex-1" />
            <span className="flex items-center gap-1 font-data text-[10px] text-white/40">
              <CalendarDays className="h-3 w-3" /> {daysUntil(row.endsAt)}d left ·{' '}
              {date(row.endsAt)}
            </span>
          </header>
          <p className="font-data text-[10px] leading-relaxed text-white/40">
            Not settled yet. It can be voted down before it locks in, and it does not mint VOTEs
            until it does.
          </p>
        </article>
      ))}

      {contestable.map((row) => {
        const decided = contests.find((contest) => contest.cycleId === row.cycleId)
        return (
          <article key={row.cycleId} className="cut-sm slab space-y-2 p-4">
            <header className="flex flex-wrap items-baseline gap-2">
              <span className="font-display text-[14px] font-bold">
                {row.delta > 0 ? '+' : ''}
                {row.delta} AURA
              </span>
              <span className="font-data text-[10px] text-white/40">
                from the cycle resolved {date(row.resolvedAt)} · window closes{' '}
                {date(row.contestEndsAt)}
              </span>
              <span className="flex-1" />
              {row.contestStatus ? (
                <span className="cut-sm border border-white/15 bg-black/30 px-2 py-0.5 font-display text-[9px] tracking-[0.18em] text-white/45">
                  CONTEST {row.contestStatus}
                </span>
              ) : (
                <SecondaryButton onClick={() => contest(row.cycleId)} disabled={busy !== null}>
                  {busy === row.cycleId ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> FILING
                    </>
                  ) : (
                    <>
                      <Zap className="h-3.5 w-3.5" /> CONTEST
                    </>
                  )}
                </SecondaryButton>
              )}
            </header>
            {decided?.resolution && (
              <p className="font-data text-[10px] text-white/45">Admin: {decided.resolution}</p>
            )}
          </article>
        )
      })}

      {open.length > 0 && (
        <p className="font-data text-[10px] leading-relaxed text-white/35">
          Contesting asks an admin to review the movement. It does not change anything by itself; an
          upheld contest reverses the delta in the ledger.
        </p>
      )}

      {error && (
        <p className="flex items-center gap-2 font-data text-[11px] text-pink-500">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {error}
        </p>
      )}
      {note && <p className="font-data text-[11px] text-aqua-500">{note}</p>}
    </div>
  )
}

/** A tiny shared badge for the "pending payment" state. */
export function PendingBadge({ status }: { status: string }) {
  const tone =
    status === 'APPLIED'
      ? 'border-aqua-500/40 bg-aqua-500/10 text-aqua-500'
      : status === 'PENDING_PAYMENT'
        ? 'border-banana-500/40 bg-banana-500/10 text-banana-500'
        : 'border-white/15 bg-black/30 text-white/40'
  return (
    <span className={`cut-sm border px-2 py-0.5 font-display text-[9px] tracking-[0.18em] ${tone}`}>
      {status.replace(/_/g, ' ')}
    </span>
  )
}
