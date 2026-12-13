// The member-facing vouch console: my Aura, my budget, the votes I cast and
// received, what is provisional, and the two purchase surfaces.
//
// It reads everything from /api/vouch, which resolves the profile from the
// session cookie -- so the console never names a profile of its own and cannot
// act as somebody else. Refresh is a version counter rather than a mutation of
// the loaded state: an action bumps it, the effect refetches, and the server
// stays the only source of truth.

import { useEffect, useState } from 'react'
import { api } from '../../lib/api/client'
import { AlertTriangle, Loader2, TrendingUp } from '../icons'
import { ProvisionalPanel } from './ProvisionalPanel'
import { PurchasePanel } from './PurchasePanel'
import { VoteForm } from './VoteForm'
import type { VouchStateView, VoteView } from './types'

const date = (iso: string | null) => (iso ? iso.slice(0, 10) : '—')

const directionTone = (direction: 'UP' | 'DOWN') =>
  direction === 'UP'
    ? 'border-aqua-500/40 bg-aqua-500/10 text-aqua-500'
    : 'border-pink-500/40 bg-pink-500/10 text-pink-500'

function VoteRow({ vote, received }: { vote: VoteView; received: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-white/6 py-2 font-data text-[11px] last:border-0">
      <span
        className={`cut-sm border px-1.5 py-0.5 font-display text-[9px] tracking-[0.16em] ${directionTone(vote.direction)}`}
      >
        {vote.direction} {vote.weight}
      </span>
      <span className="text-white/60">
        {received ? `from @${vote.voterHandle}` : `on @${vote.targetHandle}`}
      </span>
      <span className="flex-1" />
      <span className="text-white/30">
        {vote.cycleStatus.toLowerCase()} · {date(vote.createdAt)}
      </span>
    </div>
  )
}

export function VouchConsole({ profile }: { profile: { handle: string; displayName: string } }) {
  const [state, setState] = useState<VouchStateView | null>(null)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let cancelled = false
    api.get<VouchStateView>('/api/vouch').then((result) => {
      if (cancelled) return
      if (result.ok) {
        setState(result.value)
        setError('')
      } else {
        setError(result.error.message)
      }
    })
    return () => {
      cancelled = true
    }
  }, [version])

  const refresh = () => setVersion((current) => current + 1)

  if (!state && !error) {
    return (
      <p className="flex items-center gap-2 font-data text-[11px] text-white/40">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
      </p>
    )
  }

  if (!state) {
    return (
      <p className="flex items-center gap-2 font-data text-[11px] text-pink-500">
        <AlertTriangle className="h-3.5 w-3.5" /> {error}
      </p>
    )
  }

  const cycle = state.cycle
  const budget = state.budget
  const capacity = budget ? budget.votesIssued + budget.votesBought : 0
  const spent = budget ? Math.max(0, capacity - budget.remaining) : 0
  const canVote =
    cycle?.status === 'OPEN' &&
    budget !== null &&
    budget.remaining > 0 &&
    budget.auraAtIssue >= state.limits.minAuraToVote

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="font-display text-xl font-bold tracking-tight">{profile.displayName}</h2>
          <span className="font-data text-[12px] text-white/40">@{profile.handle}</span>
          <span className="flex-1" />
          <span className="cut-sm border border-lavender-500/40 bg-lavender-500/10 px-2 py-0.5 font-display text-[10px] tracking-[0.18em] text-lavender-500">
            AURA {state.aura.total}
          </span>
        </div>
        <p className="font-data text-[11px] text-white/45">
          {state.aura.settled} settled
          {state.aura.provisional > 0 && ` · +${state.aura.provisional} provisional`} · your budget
          is {Math.round(state.limits.budgetRate * 100)}% of it each cycle
        </p>
      </header>

      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline gap-3">
          <h2 className="font-display text-[12px] tracking-[0.2em] text-white/60">CYCLE</h2>
          {cycle ? (
            <span className="cut-sm border border-white/15 bg-black/30 px-2 py-0.5 font-display text-[9px] tracking-[0.18em] text-white/55">
              {cycle.status}
            </span>
          ) : (
            <span className="font-data text-[10px] text-white/35">none yet</span>
          )}
        </div>

        {cycle && (
          <div className="cut-sm slab space-y-2 p-4">
            <div className="flex flex-wrap gap-x-6 gap-y-1 font-data text-[11px] text-white/50">
              <span>OPENED {date(cycle.openedAt)}</span>
              {cycle.status === 'OPEN' && <span>CLOSES {date(cycle.closesAt)}</span>}
              {cycle.status === 'RESOLVED' && <span>RESOLVED {date(cycle.resolvedAt)}</span>}
              {cycle.status === 'RESOLVED' && (
                <span className="text-banana-500">
                  CONTEST WINDOW UNTIL {date(cycle.contestEndsAt)}
                </span>
              )}
            </div>

            {budget && (
              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between font-data text-[11px]">
                  <span className="text-white/55">
                    {budget.remaining} of {capacity} VOTEs left
                    {budget.votesBought > 0 && ` (${budget.votesBought} bought)`}
                  </span>
                  <span className="text-white/30">
                    {spent} spent · snapshot {budget.auraAtIssue} AURA
                  </span>
                </div>
                <div className="h-1.5 w-full bg-white/10">
                  <div
                    className="h-full bg-gradient-to-r from-aqua-500 to-lavender-500"
                    style={{ width: `${capacity > 0 ? (budget.remaining / capacity) * 100 : 0}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        <VoteForm
          budget={state.budget}
          limits={state.limits}
          disabled={!canVote}
          onVoted={refresh}
        />
      </section>

      <section className="space-y-2">
        <div className="flex items-baseline gap-3">
          <h2 className="font-display text-[12px] tracking-[0.2em] text-white/60">
            VOTES RECEIVED
          </h2>
          <span className="font-data text-[10px] text-white/35">
            {state.votesReceived.length} shown
          </span>
        </div>
        {state.votesReceived.length === 0 ? (
          <p className="cut-sm border border-white/10 bg-black/30 px-4 py-4 font-data text-[11px] text-white/35">
            Nobody has voted on you yet.
          </p>
        ) : (
          <div className="cut-sm slab px-4 py-1">
            {state.votesReceived.map((vote) => (
              <VoteRow key={vote.id} vote={vote} received />
            ))}
          </div>
        )}

        {state.votesCast.length > 0 && (
          <>
            <h2 className="pt-2 font-display text-[12px] tracking-[0.2em] text-white/60">
              VOTES YOU CAST
            </h2>
            <div className="cut-sm slab px-4 py-1">
              {state.votesCast.map((vote) => (
                <VoteRow key={vote.id} vote={vote} received={false} />
              ))}
            </div>
          </>
        )}
      </section>

      <ProvisionalPanel
        vesting={state.vesting}
        contestable={state.contestable}
        contests={state.contests}
        onChanged={refresh}
      />

      <PurchasePanel />

      <p className="flex items-center gap-2 border-t border-white/8 pt-4 font-data text-[10px] text-white/30">
        <TrendingUp className="h-3.5 w-3.5" /> Aura is a credibility signal, not an asset: it is
        never transferable, and no purchase moves your own number without vesting and
        contestability.
      </p>
    </div>
  )
}
