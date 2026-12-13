// The audit trail: one row per successful write through /api/admin.
//
// The rows are written by middleware, not by the handlers, so this is a read of
// what actually happened rather than of what each endpoint remembered to say.
// A row carries no request body and no token -- path, method, status, actor --
// and that is all this renders.

import { useEffect, useState } from 'react'
import { AlertTriangle, Loader2 } from '../icons'
import { api } from '../../lib/api/client'
import type { AdminAuditRecord } from '../../lib/db/moderation'

/** `{"status":200}` → `200`, and nothing at all for anything malformed. */
function statusOf(detail: string | null): string {
  if (!detail) return ''
  try {
    const parsed = JSON.parse(detail) as { status?: unknown }
    return typeof parsed.status === 'number' ? String(parsed.status) : ''
  } catch {
    return ''
  }
}

export function AuditLog() {
  const [entries, setEntries] = useState<AdminAuditRecord[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    api
      .get<{ entries: AdminAuditRecord[] }>('/api/admin/moderation/audit?limit=200')
      .then((result) => {
        if (cancelled) return
        if (result.ok) setEntries(result.value.entries)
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

  if (!entries) {
    return (
      <p className="flex items-center gap-2 font-data text-[11px] text-white/40">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
      </p>
    )
  }

  if (entries.length === 0) {
    return (
      <p className="cut-sm border border-white/10 bg-black/30 px-4 py-6 text-center font-data text-[11px] text-white/35">
        No admin writes recorded yet.
      </p>
    )
  }

  return (
    <ul className="cut-sm slab divide-y divide-white/8">
      {entries.map((entry) => (
        <li
          key={entry.id}
          className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5 font-data text-[11px]"
        >
          <span className="text-white/35">{entry.createdAt.replace('T', ' ').slice(0, 19)}</span>
          <span className="font-display text-[9px] tracking-[0.18em] text-aqua-500">
            {entry.action}
          </span>
          <span className="min-w-0 flex-1 truncate text-white/70">{entry.subject ?? '—'}</span>
          <span className="text-white/35">{statusOf(entry.detail)}</span>
          <span className="max-w-52 truncate text-white/50">{entry.actor ?? 'service token'}</span>
        </li>
      ))}
    </ul>
  )
}
