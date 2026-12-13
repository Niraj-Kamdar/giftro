// The admin vouch console: open a cycle, preview every movement, commit it,
// and read the history -- plus the contest queue that follows a resolution.
//
// PREVIEW and COMMIT call the same server-side preview function, so the table
// an admin approves is exactly what resolution will write. COMMIT asks twice:
// the first click arms, the second sends, because this is the one action in the
// product that moves every profile's Aura at once.

import { useEffect, useState } from 'react'
import { api } from '../../lib/api/client'
import type { VouchPreview } from '../../lib/aura/vouch'
import { PrimaryButton, SecondaryButton } from '../forms/controls'
import { AlertTriangle, Check, ChevronDown, Loader2, Plus, X, Zap } from '../icons'

type AdminCycle = {
  id: string
  status: 'DRAFT' | 'OPEN' | 'RESOLVED' | 'CANCELLED'
  openedAt: string | null
  closesAt: string | null
  resolvedAt: string | null
  contestEndsAt: string | null
  summary: Record<string, number> | null
  createdAt: string
}

type AdminContest = {
  id: string
  cycleId: string
  handle: string
  delta: number
  reason: string | null
  status: 'OPEN' | 'UPHELD' | 'DISMISSED'
  createdAt: string
  decidedAt: string | null
  resolution: string | null
}

type CyclesResponse = {
  cycles: AdminCycle[]
  open: { id: string } | null
  config: Record<string, number>
  limits: Record<string, number>
}

const date = (iso: string | null) => (iso ? iso.slice(0, 10) : '—')

const shortId = (id: string) => id.slice(0, 8)

const STATUS_TONE: Record<string, string> = {
  OPEN: 'border-aqua-500/40 bg-aqua-500/10 text-aqua-500',
  RESOLVED: 'border-lavender-500/40 bg-lavender-500/10 text-lavender-500',
  DRAFT: 'border-banana-500/40 bg-banana-500/10 text-banana-500',
  CANCELLED: 'border-white/15 bg-black/30 text-white/40',
}

function Status({ status }: { status: string }) {
  return (
    <span
      className={`cut-sm border px-2 py-0.5 font-display text-[9px] tracking-[0.18em] ${STATUS_TONE[status] ?? STATUS_TONE.CANCELLED}`}
    >
      {status}
    </span>
  )
}

export function VouchCycle() {
  const [data, setData] = useState<CyclesResponse | null>(null)
  const [contests, setContests] = useState<AdminContest[]>([])
  const [preview, setPreview] = useState<{ cycle: AdminCycle; preview: VouchPreview } | null>(null)
  const [onlyMoved, setOnlyMoved] = useState(true)
  // The cycle id whose COMMIT is armed, not a boolean: arming one cycle must
  // not carry over to another.
  const [armed, setArmed] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')

  const load = async () => {
    const [cycles, queue] = await Promise.all([
      api.get<CyclesResponse>('/api/admin/vouch/cycles'),
      api.get<{ contests: AdminContest[] }>('/api/admin/vouch/contests'),
    ])
    if (cycles.ok) setData(cycles.value)
    else setError(cycles.error.message)
    if (queue.ok) setContests(queue.value.contests)
  }

  useEffect(() => {
    let cancelled = false
    Promise.all([
      api.get<CyclesResponse>('/api/admin/vouch/cycles'),
      api.get<{ contests: AdminContest[] }>('/api/admin/vouch/contests'),
    ]).then(([cycles, queue]) => {
      if (cancelled) return
      if (cycles.ok) setData(cycles.value)
      else setError(cycles.error.message)
      if (queue.ok) setContests(queue.value.contests)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const act = async (key: string, work: () => Promise<string | void>) => {
    setBusy(key)
    setError('')
    setNote('')
    try {
      const message = await work()
      if (message) setNote(message)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem))
    } finally {
      setBusy(null)
    }
  }

  const open = () =>
    act('open', async () => {
      const result = await api.post<{ cycle: AdminCycle; vestingReleased: number }>(
        '/api/admin/vouch/cycles',
        {},
      )
      if (!result.ok) throw new Error(result.error.message)
      await load()
      setNote(
        `Cycle ${shortId(result.value.cycle.id)} opened` +
          (result.value.vestingReleased > 0
            ? ` · ${result.value.vestingReleased} vesting schedule(s) settled first`
            : ''),
      )
    })

  const loadPreview = (id: string) =>
    act(id, async () => {
      const result = await api.get<{ cycle: AdminCycle; preview: VouchPreview }>(
        `/api/admin/vouch/cycles/${id}/preview`,
      )
      if (!result.ok) throw new Error(result.error.message)
      setPreview(result.value)
      setArmed(null)
    })

  const commit = (id: string) =>
    act(`commit-${id}`, async () => {
      const result = await api.post<{ cycle: AdminCycle }>(
        `/api/admin/vouch/cycles/${id}/resolve`,
        {},
      )
      if (!result.ok) throw new Error(result.error.message)
      setArmed(null)
      setPreview(null)
      await load()
      setNote(`Cycle ${shortId(id)} committed. Deltas are in the ledger; contests are open.`)
    })

  const decide = (contest: AdminContest, decision: 'UPHELD' | 'DISMISSED') =>
    act(`contest-${contest.id}`, async () => {
      const result = await api.post<AdminContest>(`/api/admin/vouch/contests/${contest.id}`, {
        decision,
        resolution:
          decision === 'UPHELD' ? 'Contest upheld; movement reversed.' : 'No change warranted.',
      })
      if (!result.ok) throw new Error(result.error.message)
      setContests((current) => current.map((row) => (row.id === contest.id ? result.value : row)))
      setNote(`Contest on @${contest.handle} ${decision.toLowerCase()}.`)
    })

  if (!data && !error) {
    return (
      <p className="flex items-center gap-2 font-data text-[11px] text-white/40">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
      </p>
    )
  }

  const rows = preview
    ? [...preview.preview.profiles]
        .filter((row) => !onlyMoved || row.delta !== 0)
        .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.handle.localeCompare(b.handle))
    : []

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={open}
          disabled={busy !== null || data?.open != null}
          className="cut-sm flex items-center gap-2 border border-aqua-500/45 bg-aqua-500/12 px-4 py-2 font-display text-[10px] tracking-[0.18em] text-aqua-500 transition enabled:hover:bg-aqua-500/20 disabled:cursor-not-allowed disabled:opacity-35"
        >
          {busy === 'open' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Plus className="h-3.5 w-3.5" />
          )}
          OPEN CYCLE
        </button>
        {data?.open && (
          <span className="font-data text-[11px] text-white/45">
            one cycle is open: {shortId(data.open.id)}
          </span>
        )}
      </div>

      {error && (
        <p className="flex items-center gap-2 font-data text-[11px] text-pink-500">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {error}
        </p>
      )}
      {note && <p className="font-data text-[11px] text-aqua-500">{note}</p>}

      <div className="space-y-2">
        {(data?.cycles ?? []).map((cycle) => (
          <article key={cycle.id} className="cut-sm slab space-y-2 p-4">
            <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Status status={cycle.status} />
              <span className="font-data text-[11px] text-white/60">{shortId(cycle.id)}</span>
              <span className="font-data text-[10px] text-white/35">
                opened {date(cycle.openedAt)} · closes {date(cycle.closesAt)} · resolved{' '}
                {date(cycle.resolvedAt)}
              </span>
              <span className="flex-1" />
              <SecondaryButton
                onClick={() => loadPreview(cycle.id)}
                disabled={busy !== null}
                className="px-3 py-1.5"
              >
                {busy === cycle.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
                PREVIEW
              </SecondaryButton>
              {cycle.status === 'OPEN' && (
                <PrimaryButton
                  onClick={() => (armed === cycle.id ? commit(cycle.id) : setArmed(cycle.id))}
                  disabled={busy !== null}
                  className="px-3 py-1.5"
                >
                  {busy === `commit-${cycle.id}` ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : armed === cycle.id ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Zap className="h-3.5 w-3.5" />
                  )}
                  {armed === cycle.id ? 'CONFIRM COMMIT' : 'COMMIT'}
                </PrimaryButton>
              )}
            </header>

            {cycle.contestEndsAt && (
              <p className="font-data text-[10px] text-banana-500">
                contest window until {date(cycle.contestEndsAt)}
              </p>
            )}

            {cycle.summary && (
              <p className="font-data text-[10px] leading-relaxed text-white/40">
                {cycle.summary.countedVotes ?? 0} votes counted · {cycle.summary.rejectedVotes ?? 0}{' '}
                rejected · {cycle.summary.movedUp ?? 0} up / {cycle.summary.movedDown ?? 0} down ·
                ledger entries {cycle.summary.ledgerEntries ?? 0}
              </p>
            )}
          </article>
        ))}
      </div>

      {preview && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-[12px] tracking-[0.2em] text-white/60">
              PREVIEW · {shortId(preview.cycle.id)}
            </h2>
            <span className="flex-1" />
            <button
              type="button"
              onClick={() => setOnlyMoved((current) => !current)}
              aria-pressed={onlyMoved}
              className={`cut-sm border px-3 py-1.5 font-display text-[9px] tracking-[0.18em] transition ${
                onlyMoved
                  ? 'border-aqua-500/45 bg-aqua-500/12 text-aqua-500'
                  : 'border-white/10 bg-black/30 text-white/45'
              }`}
            >
              ONLY MOVED
            </button>
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="cut-sm border border-white/10 bg-black/30 px-3 py-1.5 font-display text-[9px] tracking-[0.18em] text-white/45"
            >
              CLOSE
            </button>
          </div>

          <div className="cut-sm slab grid grid-cols-2 gap-3 p-4 font-data text-[11px] sm:grid-cols-4">
            <Stat label="PROFILES" value={preview.preview.totals.profiles} />
            <Stat label="VOTES" value={preview.preview.totals.countedVotes} />
            <Stat label="REJECTED" value={preview.preview.totals.rejectedVotes} />
            <Stat label="GAINED" value={preview.preview.totals.auraGained} tone="text-aqua-500" />
            <Stat label="LOST" value={-preview.preview.totals.auraLost} tone="text-pink-500" />
            <Stat label="UP" value={preview.preview.totals.movedUp} />
            <Stat label="DOWN" value={preview.preview.totals.movedDown} />
            <Stat label="UNCHANGED" value={preview.preview.totals.unchanged} />
          </div>

          {rows.length === 0 ? (
            <p className="cut-sm border border-white/10 bg-black/30 px-4 py-4 font-data text-[11px] text-white/35">
              Nothing moves.
            </p>
          ) : (
            <div className="cut-sm slab max-h-[420px] overflow-auto">
              <table className="w-full border-collapse font-data text-[11px]">
                <thead className="sticky top-0 bg-[#0a0a14] text-left text-white/35">
                  <tr>
                    <th className="px-3 py-2 font-normal">PROFILE</th>
                    <th className="px-3 py-2 text-right font-normal">BEFORE</th>
                    <th className="px-3 py-2 text-right font-normal">UP</th>
                    <th className="px-3 py-2 text-right font-normal">DOWN</th>
                    <th className="px-3 py-2 text-right font-normal">TARGET</th>
                    <th className="px-3 py-2 text-right font-normal">VOTER</th>
                    <th className="px-3 py-2 text-right font-normal">DELTA</th>
                    <th className="px-3 py-2 text-right font-normal">AFTER</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.profileId} className="border-t border-white/6">
                      <td className="px-3 py-1.5 text-white/70">{row.handle}</td>
                      <td className="px-3 py-1.5 text-right text-white/40">{row.auraBefore}</td>
                      <td className="px-3 py-1.5 text-right text-aqua-500/70">{row.upWeight}</td>
                      <td className="px-3 py-1.5 text-right text-pink-500/70">{row.downWeight}</td>
                      <td className="px-3 py-1.5 text-right text-white/55">{row.targetDelta}</td>
                      <td className="px-3 py-1.5 text-right text-white/55">{row.voterDelta}</td>
                      <td
                        className={`px-3 py-1.5 text-right font-bold ${
                          row.delta > 0
                            ? 'text-aqua-500'
                            : row.delta < 0
                              ? 'text-pink-500'
                              : 'text-white/30'
                        }`}
                      >
                        {row.delta > 0 ? '+' : ''}
                        {row.delta}
                      </td>
                      <td className="px-3 py-1.5 text-right text-white/70">{row.auraAfter}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {preview.preview.rejected.length > 0 && (
            <p className="font-data text-[10px] leading-relaxed text-banana-500">
              {preview.preview.rejected.length} votes will not count:{' '}
              {[...new Set(preview.preview.rejected.map((entry) => entry.reason))].join(', ')}
            </p>
          )}
        </section>
      )}

      <section className="space-y-3">
        <h2 className="font-display text-[12px] tracking-[0.2em] text-white/60">CONTESTS</h2>
        {contests.length === 0 ? (
          <p className="cut-sm border border-white/10 bg-black/30 px-4 py-4 font-data text-[11px] text-white/35">
            No contests filed.
          </p>
        ) : (
          contests.map((contest) => (
            <article key={contest.id} className="cut-sm slab space-y-2 p-4">
              <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-display text-[13px] font-bold">@{contest.handle}</span>
                <span
                  className={`font-data text-[11px] ${contest.delta >= 0 ? 'text-aqua-500' : 'text-pink-500'}`}
                >
                  {contest.delta > 0 ? '+' : ''}
                  {contest.delta} AURA
                </span>
                <Status status={contest.status} />
                <span className="flex-1" />
                {contest.status === 'OPEN' && (
                  <>
                    <SecondaryButton
                      onClick={() => decide(contest, 'DISMISSED')}
                      disabled={busy !== null}
                      className="px-3 py-1.5"
                    >
                      <X className="h-3.5 w-3.5" /> DISMISS
                    </SecondaryButton>
                    <PrimaryButton
                      onClick={() => decide(contest, 'UPHELD')}
                      disabled={busy !== null}
                      className="px-3 py-1.5"
                    >
                      {busy === `contest-${contest.id}` ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Check className="h-3.5 w-3.5" />
                      )}
                      UPHOLD
                    </PrimaryButton>
                  </>
                )}
              </header>
              {contest.reason && (
                <p className="font-data text-[10px] leading-relaxed text-white/45">
                  “{contest.reason}”
                </p>
              )}
              {contest.resolution && (
                <p className="font-data text-[10px] text-white/35">Admin: {contest.resolution}</p>
              )}
            </article>
          ))
        )}
      </section>
    </div>
  )
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div>
      <div className="text-[9px] tracking-[0.18em] text-white/30">{label}</div>
      <div className={`text-[15px] ${tone ?? 'text-white/75'}`}>{value}</div>
    </div>
  )
}
