// F-045: the saved searches this wallet keeps, listed under the search box on
// /app. Reads the session cookie by way of the API (401 when signed out), so it
// renders nothing rather than a sign-in prompt the page already has.

import { useEffect, useState } from 'react'
import { ArrowRight, Trash2 } from '../icons'
import { api } from '../../lib/api/client'

export type SavedSearch = {
  id: string
  name: string
  query: string
  kind: 'ALL' | 'USER' | 'ORG'
  sort: 'relevance' | 'newest' | 'handle'
  createdAt: string
}

const hrefFor = (saved: SavedSearch) => {
  const params = new URLSearchParams({ q: saved.query, kind: saved.kind, sort: saved.sort })
  return `/app?${params}`
}

export function SavedSearches() {
  const [saved, setSaved] = useState<SavedSearch[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const result = await api.get<SavedSearch[]>('/api/saved-searches')
      if (cancelled) return
      // A signed-out visitor is not an error worth showing: /app already has a
      // connect line, and this section simply is not for them.
      if (!result.ok) {
        setSaved([])
        return
      }
      setSaved(result.value)
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const remove = async (id: string) => {
    setBusy(id)
    setError('')
    const result = await api.delete(`/api/saved-searches/${id}`)
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setSaved((current) => (current ?? []).filter((entry) => entry.id !== id))
  }

  if (!saved || saved.length === 0) {
    return error ? <p className="mt-6 font-data text-[10px] text-pink-500">{error}</p> : null
  }

  return (
    <section className="mt-8" aria-labelledby="saved-searches">
      <div className="flex items-baseline justify-between gap-2">
        <h2
          id="saved-searches"
          className="font-display text-[10px] tracking-[0.2em] text-white/55"
        >
          SAVED SEARCHES
        </h2>
        <a
          href="/discover"
          className="inline-flex min-h-11 items-center font-display text-[9px] tracking-[0.18em] text-white/45 transition hover:text-white"
        >
          DISCOVER <span aria-hidden className="inline-block rtl:-scale-x-100">→</span>
        </a>
      </div>

      <ul className="mt-1 space-y-1">
        {saved.map((entry) => (
          <li
            key={entry.id}
            className="cut-sm flex items-center gap-2 border border-white/10 bg-black/25 py-1 pe-1 ps-2.5"
          >
            <a
              href={hrefFor(entry)}
              className="group flex min-h-11 min-w-0 flex-1 items-center gap-2"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-display text-[11px] text-white group-hover:text-aqua-500">
                  {entry.name}
                </span>
                <span className="block truncate font-data text-[9px] text-white/45">
                  “{entry.query}” · {entry.kind} · {entry.sort}
                </span>
              </span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-white/35 transition group-hover:text-aqua-500 rtl:rotate-180" />
            </a>
            <button
              type="button"
              onClick={() => void remove(entry.id)}
              disabled={busy === entry.id}
              aria-label={`Delete saved search ${entry.name}`}
              className="flex h-11 w-11 shrink-0 items-center justify-center text-white/45 transition hover:text-pink-500 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </ul>

      {error && <p className="mt-1 font-data text-[10px] text-pink-500">{error}</p>}
    </section>
  )
}
