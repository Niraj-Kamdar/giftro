// Bird's-eye numbers for the admin dashboard: signups, kind split, minted
// count, pending org requests, plus a signups-over-time bar chart.
//
// Plain inline divs for the chart rather than a charting dependency — the one
// new dependency this phase budgeted for is AG Grid, and thirty bars is not
// worth a library.

import { useEffect, useState } from 'react'
import { AlertTriangle, BadgeCheck, Boxes, Loader2, TrendingUp, Users } from '../icons'
import { api } from '../../lib/api/client'

type Stats = {
  total: number
  byKind: { USER: number; ORG: number }
  mintedCount: number
  signupsByDay: { day: string; count: number }[]
  pendingOrgRequests: number
}

function StatCard({
  icon,
  label,
  value,
  accent = 'text-white',
}: {
  icon: React.ReactNode
  label: string
  value: string | number
  accent?: string
}) {
  return (
    <div className="cut-sm slab space-y-2 p-4">
      <div className="flex items-center gap-2 font-display text-[10px] tracking-[0.2em] text-white/40">
        {icon}
        {label}
      </div>
      <p className={`font-display text-2xl font-bold tracking-tight ${accent}`}>{value}</p>
    </div>
  )
}

function SignupsChart({ signupsByDay }: { signupsByDay: Stats['signupsByDay'] }) {
  if (signupsByDay.length === 0) {
    return (
      <p className="cut-sm border border-white/10 bg-black/30 px-4 py-6 text-center font-data text-[11px] text-white/35">
        No signups in this window.
      </p>
    )
  }

  const max = Math.max(...signupsByDay.map((d) => d.count), 1)

  return (
    <div className="flex h-32 items-end gap-[3px]">
      {signupsByDay.map((d) => (
        // `h-full` gives the bar's percentage height something definite to
        // resolve against — without it the flex item sizes to its (empty)
        // content and every bar collapses to zero.
        <div key={d.day} className="group relative h-full flex-1">
          <div
            className="absolute bottom-0 w-full bg-aqua-500/60 transition group-hover:bg-aqua-500"
            style={{ height: `${Math.max(4, (d.count / max) * 100)}%` }}
          />
          <div className="pointer-events-none absolute bottom-full left-1/2 mb-1 -translate-x-1/2 rounded-none border border-white/10 bg-black/90 px-1.5 py-0.5 font-data text-[9px] whitespace-nowrap text-white/70 opacity-0 transition group-hover:opacity-100">
            {d.day} · {d.count}
          </div>
        </div>
      ))}
    </div>
  )
}

export function StatsOverview() {
  const [stats, setStats] = useState<Stats | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    api.get<Stats>('/api/admin/stats').then((result) => {
      if (cancelled) return
      if (result.ok) setStats(result.value)
      else setError(result.error.message)
    })
    return () => {
      cancelled = true
    }
  }, [])

  if (error) {
    return (
      <p className="cut-sm flex items-center gap-2 border border-pink-500/35 bg-pink-500/8 px-4 py-3 font-data text-[11px] text-pink-500">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {error}
      </p>
    )
  }

  if (!stats) {
    return (
      <p className="flex items-center gap-2 font-data text-[11px] text-white/40">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
      </p>
    )
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard icon={<Users className="h-3.5 w-3.5" />} label="TOTAL PROFILES" value={stats.total} />
        <StatCard
          icon={<Boxes className="h-3.5 w-3.5" />}
          label="USER / ORG"
          value={`${stats.byKind.USER} / ${stats.byKind.ORG}`}
        />
        <StatCard
          icon={<BadgeCheck className="h-3.5 w-3.5" />}
          label="MINTED"
          value={stats.mintedCount}
          accent="text-aqua-500"
        />
        <StatCard
          icon={<AlertTriangle className="h-3.5 w-3.5" />}
          label="PENDING ORG REQUESTS"
          value={stats.pendingOrgRequests}
          accent={stats.pendingOrgRequests > 0 ? 'text-banana-500' : 'text-white'}
        />
      </div>

      <div className="cut-sm slab space-y-3 p-4">
        <div className="flex items-center gap-2 font-display text-[10px] tracking-[0.2em] text-white/40">
          <TrendingUp className="h-3.5 w-3.5" /> SIGNUPS — LAST 30 DAYS
        </div>
        <SignupsChart signupsByDay={stats.signupsByDay} />
      </div>
    </div>
  )
}
