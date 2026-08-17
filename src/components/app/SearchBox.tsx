// The app's "who's already here, and is this mine to claim" box. Answers
// both with one input: existing sheets show up as you type, and if what you
// typed is itself a free handle, claiming it is the last row rather than a
// separate flow.

import { useEffect, useState } from 'react'
import { ArrowRight, Loader2, Search, Sparkles } from '../icons'
import { Avatar } from '../sheet/shared'
import { api } from '../../lib/api/client'
import { useHandleCheck } from '../../hooks/useHandleCheck'
import { HANDLE_MAX_LENGTH, HANDLE_REJECTION_MESSAGES, normalizeHandle } from '../../lib/validation/handle'

type SearchHit = { handle: string; displayName: string; title: string | null; seed: number | null }

export function SearchBox({ autoFocus }: { autoFocus?: boolean }) {
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  const [check] = useHandleCheck(query)

  useEffect(() => {
    let cancelled = false
    const trimmed = query.trim()

    if (!trimmed) {
      void Promise.resolve().then(() => {
        if (!cancelled) setHits(null)
      })
      return () => {
        cancelled = true
      }
    }

    const timer = setTimeout(() => {
      void (async () => {
        const result = await api.get<{ results: SearchHit[] }>(
          `/api/search?q=${encodeURIComponent(trimmed)}`,
        )
        if (!cancelled) setHits(result.ok ? result.value.results : [])
      })()
    }, 300)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query])

  const claim = (handle: string) => {
    window.location.href = `/new?handle=${encodeURIComponent(handle)}`
  }

  const exactHandle = check.status === 'free' || check.status === 'taken' ? check.handle : null
  const exactMatchListed = hits?.some((hit) => hit.handle === exactHandle) ?? false
  const showPanel = query.trim().length > 0

  return (
    <div className="mx-auto max-w-md">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-white/35" />
        <input
          value={query}
          onChange={(event) => setQuery(normalizeHandle(event.target.value))}
          placeholder="search a handle, or claim a new one"
          maxLength={HANDLE_MAX_LENGTH}
          autoFocus={autoFocus}
          className="cut-sm w-full border border-white/12 bg-black/40 py-2.5 pr-3 pl-9 font-data text-[13px] text-white outline-none transition placeholder:text-white/25 focus:border-aqua-500/50 focus:shadow-[0_0_0_1px_rgba(0,245,212,0.5)]"
        />
      </div>

      {showPanel && (
        <div className="cut-sm mt-2 border border-white/10 bg-black/70 text-left backdrop-blur-sm">
          {hits === null && (
            <p className="flex items-center gap-1.5 px-3 py-3 font-data text-[11px] text-white/40">
              <Loader2 className="h-3 w-3 animate-spin" /> searching…
            </p>
          )}

          {hits !== null && hits.length > 0 && (
            <ul>
              {hits.map((hit) => (
                <li key={hit.handle}>
                  <a
                    href={`/${hit.handle}`}
                    className="group flex items-center gap-3 border-b border-white/8 px-3 py-2.5 transition last:border-b-0 hover:bg-white/5"
                  >
                    <Avatar seed={hit.seed ?? 0} level={1} pct={0} size="h-8 w-8" label={null} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-display text-[12px] font-semibold text-white">
                        {hit.displayName}
                      </span>
                      <span className="block truncate font-data text-[10px] text-white/40">
                        giftro.dev/{hit.handle}
                      </span>
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-white/20 transition group-hover:text-white/60" />
                  </a>
                </li>
              ))}
            </ul>
          )}

          {hits !== null && check.status === 'free' && !exactMatchListed && (
            <button
              type="button"
              onClick={() => claim(check.handle)}
              className="flex w-full items-center gap-3 border-t border-aqua-500/20 bg-aqua-500/5 px-3 py-2.5 text-left transition hover:bg-aqua-500/10"
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-aqua-500" />
              <span className="min-w-0 flex-1">
                <span className="block font-display text-[11px] tracking-[0.16em] text-aqua-500">
                  CLAIM giftro.dev/{check.handle}
                </span>
                <span className="block font-data text-[10px] text-white/40">nobody has it yet</span>
              </span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-aqua-500" />
            </button>
          )}

          {hits !== null && hits.length === 0 && check.status !== 'free' && (
            <p className="px-3 py-3 font-data text-[11px] text-white/35">
              {check.status === 'invalid' ? HANDLE_REJECTION_MESSAGES[check.reason] : 'No matches.'}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
