// F-112: the partner applications an admin can read.
//
// Read-only on purpose. There is no decision endpoint yet, so the tab shows
// the application and its stored status rather than buttons that would not do
// anything. Contact details are shown because this is the Access-gated admin
// surface, not a public one.

import { useEffect, useState } from 'react'
import { AlertTriangle, ArrowUpRight, Loader2 } from '../icons'
import { api } from '../../lib/api/client'

type PartnerRequest = {
  id: string
  name: string
  contact: string
  link: string | null
  about: string
  status: 'PENDING' | 'APPROVED' | 'REJECTED'
  createdAt: string
}

export function PartnerRequests() {
  const [rows, setRows] = useState<{ requests: PartnerRequest[]; total: number } | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    void api.get<{ requests: PartnerRequest[]; total: number }>(
      '/api/admin/partner-requests?limit=500',
    ).then((result) => {
      if (cancelled) return
      if (result.ok) setRows(result.value)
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

  if (!rows) {
    return (
      <p className="flex items-center gap-2 font-data text-[11px] text-white/40">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
      </p>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <h2 className="font-display text-[11px] tracking-[0.2em] text-white/80">
          PARTNER APPLICATIONS
        </h2>
        <span className="font-data text-[10px] text-white/45">{rows.total} total</span>
      </div>

      {rows.requests.length === 0 ? (
        <p className="font-data text-[11px] text-white/40">
          No applications yet. They arrive from /partners.
        </p>
      ) : (
        <ul className="space-y-3">
          {rows.requests.map((row) => (
            <li key={row.id} className="cut-sm slab p-4">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-sm font-semibold tracking-tight text-white">
                  {row.name}
                </h3>
                <span className="font-display text-[9px] tracking-[0.18em] text-banana-500">
                  {row.status}
                </span>
                <span className="flex-1" />
                <span className="font-data text-[10px] text-white/45">
                  {row.createdAt.slice(0, 10)}
                </span>
              </div>

              <p className="mt-1 font-data text-[10px] break-all text-white/55">{row.contact}</p>
              {row.link && (
                <a
                  href={row.link}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="mt-1 inline-flex items-center gap-1 font-data text-[10px] text-aqua-500 transition hover:text-white"
                >
                  {row.link} <ArrowUpRight className="h-3 w-3" />
                </a>
              )}
              <p className="mt-2 text-[12px] leading-relaxed whitespace-pre-wrap text-white/70">
                {row.about}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
