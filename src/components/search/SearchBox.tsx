// The one search box, on the landing page and in the app.
//
// It answers two questions from a single input, because to a person they are
// one question: "who is at this name" and "can I have it". Existing giftros
// come back as rows you open; if what you typed is a free handle, claiming it
// is the last row rather than a separate form. Nothing here needs a wallet —
// searching and reading are public, and only /new asks anyone to connect.

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowRight, Loader2, Search, Sparkles } from '../icons'
import { Avatar } from '../sheet/avatar'
import { api } from '../../lib/api/client'
import { useHandleCheck, type HandleCheckState } from '../../hooks/useHandleCheck'
import { HANDLE_REJECTION_MESSAGES } from '../../lib/validation/handle'

type SearchHit = { handle: string; displayName: string; title: string | null; seed: number | null }

/** A row you can land on with the arrow keys — a result, or the claim offer. */
type Row = { kind: 'hit'; hit: SearchHit } | { kind: 'claim'; handle: string }

const MAX_QUERY_LENGTH = 64

const SIZES = {
  md: { input: 'py-2.5 pr-3 pl-9 text-[13px]', icon: 'left-3 h-3.5 w-3.5' },
  lg: { input: 'py-3.5 pr-4 pl-11 text-[15px]', icon: 'left-4 h-4 w-4' },
  xl: { input: 'py-5 pr-4 pl-14 text-[17px]', icon: 'left-5 h-5 w-5' },
} as const

// The box sits on a near-black page, so a translucent field disappeared into
// it. It gets a surface lighter than the page, a border you can actually see,
// and a permanent gradient halo — the one input on the page is allowed to be
// the loudest thing on it.
const FIELD =
  'cut-sm relative w-full border border-white/25 bg-[#0c0c18] font-data text-white outline-none ' +
  'transition placeholder:text-white/35 hover:border-white/40 focus:border-aqua-500 ' +
  'focus:shadow-[0_0_0_1px_#00f5d4]'

export function SearchBox({
  autoFocus,
  size = 'md',
  placeholder = 'search a name, or type the handle you want',
  halo = true,
}: {
  autoFocus?: boolean
  size?: keyof typeof SIZES
  placeholder?: string
  /**
   * The gradient bloom. On a page whose whole point is the search box it is
   * the loudest thing there; in a header, where the box is one control among
   * several, it reads as a mistake. Off there.
   */
  halo?: boolean
}) {
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  const [active, setActive] = useState(0)
  const [dismissed, setDismissed] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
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
    }, 250)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query])

  const open = (handle: string) => {
    window.location.href = `/${encodeURIComponent(handle)}`
  }
  const claim = (handle: string) => {
    window.location.href = `/new?handle=${encodeURIComponent(handle)}`
  }

  // The claim row is suppressed when the exact handle is already a result, so
  // the panel never offers a handle it has just shown as somebody's.
  const exact = 'handle' in check ? check.handle : null
  const listed = hits?.some((hit) => hit.handle === exact) ?? false
  const rows: Row[] = [
    ...(hits ?? []).map((hit): Row => ({ kind: 'hit', hit })),
    ...(check.status === 'free' && !listed ? [{ kind: 'claim' as const, handle: check.handle }] : []),
  ]

  const activate = (row: Row) => (row.kind === 'hit' ? open(row.hit.handle) : claim(row.handle))

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      setDismissed(true)
      inputRef.current?.blur()
      return
    }
    if (!rows.length) return

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : rows.length - 1
      setActive((current) => (current + step) % rows.length)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      activate(rows[Math.min(active, rows.length - 1)])
    }
  }

  const onChange = (value: string) => {
    setQuery(value)
    setActive(0)
    setDismissed(false)
  }

  const showPanel = query.trim().length > 0 && !dismissed
  const isActive = (index: number) => index === Math.min(active, rows.length - 1)

  return (
    <div className="relative w-full">
      <div className="relative">
        {halo && (
          <div
            className="pointer-events-none absolute -inset-1.5 bg-gradient-to-r from-aqua-500/35 via-lavender-500/35 to-pink-500/35 opacity-70 blur-xl"
            aria-hidden
          />
        )}
        <Search
          className={`pointer-events-none absolute top-1/2 z-10 -translate-y-1/2 text-aqua-500/70 ${SIZES[size].icon}`}
        />
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          maxLength={MAX_QUERY_LENGTH}
          autoFocus={autoFocus}
          aria-label="Search Giftro"
          autoComplete="off"
          spellCheck={false}
          className={`${FIELD} ${SIZES[size].input}`}
        />
      </div>

      {/* The panel is overlaid rather than in flow: the app centres this box
          vertically, so a panel that took up space would shove the page around
          on every keystroke. */}
      {showPanel && (
        <div className="cut-sm absolute inset-x-0 top-full z-20 mt-2 border border-white/18 bg-[#0a0a14] text-left shadow-[0_18px_50px_-20px_#000]">
          {hits === null ? (
            <p className="flex items-center gap-1.5 px-3 py-3 font-data text-[11px] text-white/40">
              <Loader2 className="h-3 w-3 animate-spin" /> searching…
            </p>
          ) : (
            <>
              {rows.map((row, index) =>
                row.kind === 'hit' ? (
                  <a
                    key={`hit-${row.hit.handle}`}
                    href={`/${row.hit.handle}`}
                    onMouseEnter={() => setActive(index)}
                    className={`group flex items-center gap-3 border-b border-white/8 px-3 py-2.5 transition last:border-b-0 ${
                      isActive(index) ? 'bg-white/6' : ''
                    }`}
                  >
                    <Avatar
                      seed={row.hit.seed ?? 0}
                      level={1}
                      pct={0}
                      size="h-8 w-8"
                      label={null}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-display text-[12px] font-semibold text-white">
                        {row.hit.displayName}
                      </span>
                      <span className="block truncate font-data text-[10px] text-white/40">
                        giftro.fun/{row.hit.handle}
                        {row.hit.title && <span className="text-white/25"> · {row.hit.title}</span>}
                      </span>
                    </span>
                    <ArrowRight
                      className={`h-3.5 w-3.5 shrink-0 transition ${
                        isActive(index) ? 'text-white/60' : 'text-white/20'
                      }`}
                    />
                  </a>
                ) : (
                  <button
                    key="claim"
                    type="button"
                    onClick={() => claim(row.handle)}
                    onMouseEnter={() => setActive(index)}
                    className={`flex w-full items-center gap-3 border-t border-aqua-500/20 px-3 py-2.5 text-left transition first:border-t-0 ${
                      isActive(index) ? 'bg-aqua-500/12' : 'bg-aqua-500/5'
                    }`}
                  >
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-aqua-500" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-display text-[11px] tracking-[0.16em] text-aqua-500">
                        CLAIM giftro.fun/{row.handle}
                      </span>
                      <span className="block font-data text-[10px] text-white/40">
                        nobody has this one
                      </span>
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-aqua-500" />
                  </button>
                ),
              )}

              {rows.length === 0 && <EmptyLine query={query} check={check} />}
            </>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Zero results is three different situations. A handle still being checked is
 * not "nothing found" yet, and a query that could never be a handle should not
 * be told about the handle charset — it is a search for a name, not a claim.
 */
function EmptyLine({ query, check }: { query: string; check: HandleCheckState }) {
  if (check.status === 'checking') {
    return (
      <p className="flex items-center gap-1.5 px-3 py-3 font-data text-[11px] text-white/40">
        <Loader2 className="h-3 w-3 animate-spin" /> checking that handle…
      </p>
    )
  }

  const looksLikeAHandle = !/\s/.test(query.trim())
  const hint =
    check.status === 'invalid' && looksLikeAHandle
      ? `Not a usable handle — ${HANDLE_REJECTION_MESSAGES[check.reason].toLowerCase()}`
      : 'Nobody here by that name yet.'

  return <p className="px-3 py-3 font-data text-[11px] text-white/35">{hint}</p>
}
