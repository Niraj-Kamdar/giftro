// Owner-only analytics for one sheet: views by day, where views came from and
// which links were clicked.
//
// It fetches rather than taking props because the numbers must never be in the
// HTML of a page a non-owner can load: the edit page lets a signed-out visitor
// through (the owner has to be able to sign in there), so anything passed
// server-side would be rendered for them too. The API is the gate; this panel
// only exists behind the editor's wallet check.

import { useEffect, useState } from 'react'
import { api } from '../../lib/api/client'
import type { AnalyticsSummary } from '../../lib/analytics/db'
import { ArrowUpRight, Signal, TrendingUp } from '../icons'
import { FormError } from '../forms/controls'
import { EmptyState } from '../ui/EmptyState'
import { Skeleton, SkeletonText } from '../ui/Skeleton'
import { formatNumber } from '../../lib/format'

const CARD = 'cut-sm border border-white/10 bg-black/30'
const HEAD =
  'flex items-center gap-2 border-b border-white/10 px-3 py-2 font-display text-[10px] tracking-[0.2em] text-white/70'

function Stat({ label, value, accent }: { label: string; value: number; accent: string }) {
  return (
    <div className={`${CARD} px-3 py-3`}>
      <div className="font-data text-[9px] tracking-[0.18em] text-white/55">{label}</div>
      <div className={`mt-1 font-display text-2xl leading-none font-bold ${accent}`}>
        {formatNumber(value)}
      </div>
    </div>
  )
}

function Empty({ children }: { children: string }) {
  return <p className="px-3 py-6 text-center font-data text-[11px] text-white/55">{children}</p>
}export function AnalyticsPanel({ handle }: { handle: string }) {
  const [data, setData] = useState<AnalyticsSummary | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true

    void api
      .get<AnalyticsSummary>(`/api/profile/${encodeURIComponent(handle)}/analytics`)
      .then((result) => {
        if (!alive) return
        if (result.ok) setData(result.value)
        else setError(result.error.message)
      })

    return () => {
      alive = false
    }
  }, [handle])

  if (error) return <FormError message={error} />

  if (!data) {
    return (
      <div className="space-y-5" aria-busy="true">
        <SkeletonText lines={2} className="max-w-2xl" />
        <div className="grid gap-2 sm:grid-cols-3">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-[68px]" />
          ))}
        </div>
        <div className={`${CARD} p-3`}>
          <SkeletonText lines={4} />
        </div>
      </div>
    )
  }

  const maxViews = Math.max(1, ...data.viewsByDay.map((row) => row.views))
  const referred = data.referrers.reduce((sum, row) => sum + row.views, 0)
  const direct = Math.max(0, data.totals.views - referred)

  return (
    <div className="space-y-5">
      <p className="max-w-2xl font-data text-[11px] leading-relaxed text-white/55">
        Private to you. One visitor counts once a day; the stored rows carry a
        keyed hash, a day and a hostname — never an IP address or browser string.
      </p>

      <div className="grid gap-2 sm:grid-cols-3">
        <Stat label="VIEWS" value={data.totals.views} accent="text-white" />
        <Stat label="VISITORS" value={data.totals.visitors} accent="text-aqua-500" />
        <Stat label="LINK CLICKS" value={data.totals.clicks} accent="text-lavender-500" />
      </div>

      <section className={CARD}>
        <header className={HEAD}>
          <TrendingUp className="h-3.5 w-3.5 text-aqua-500" /> VIEWS BY DAY
        </header>
        {data.viewsByDay.length === 0 ? (
          <EmptyState
            title="NO VIEWS RECORDED YET"
            action={{ label: 'OPEN YOUR GIFTRO', href: `/${handle}` }}
          >
            They start counting as soon as somebody opens the sheet with JavaScript on.
            Sharing the link is what gets the first one.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-white/5">
            {data.viewsByDay.map((row) => (
              <li key={row.day} className="flex items-center gap-3 px-3 py-2">
                <span className="w-24 shrink-0 font-data text-[11px] text-white/55">{row.day}</span>
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/8">
                  <span
                    className="block h-full rounded-full bg-aqua-500"
                    style={{ width: `${Math.max(4, (row.views / maxViews) * 100)}%` }}
                  />
                </span>
                <span className="w-8 shrink-0 text-right font-data text-[11px] text-white/80">
                  {row.views}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className={CARD}>
          <header className={HEAD}>
            <Signal className="h-3.5 w-3.5 text-aqua-500" /> TOP REFERRERS
          </header>
          {data.totals.views === 0 ? (
            <Empty>Nothing yet.</Empty>
          ) : (
            <ul className="divide-y divide-white/5">
              {direct > 0 && (
                <li className="flex items-center justify-between px-3 py-2 font-data text-[11px]">
                  <span className="text-white/55">direct / unknown</span>
                  <span className="text-white/80">{direct}</span>
                </li>
              )}
              {data.referrers.map((row) => (
                <li
                  key={row.host}
                  className="flex items-center justify-between gap-3 px-3 py-2 font-data text-[11px]"
                >
                  <span className="truncate text-white/55">{row.host}</span>
                  <span className="shrink-0 text-white/80">{row.views}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={CARD}>
          <header className={HEAD}>
            <ArrowUpRight className="h-3.5 w-3.5 text-lavender-500" /> LINK CLICKS
          </header>
          {data.links.length === 0 ? (
            <Empty>No outbound clicks yet.</Empty>
          ) : (
            <ul className="divide-y divide-white/5">
              {data.links.map((row) => (
                <li
                  key={row.host}
                  className="flex items-center justify-between gap-3 px-3 py-2 font-data text-[11px]"
                >
                  <span className="truncate text-white/55">{row.host}</span>
                  <span className="shrink-0 text-white/80">{row.clicks}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}
