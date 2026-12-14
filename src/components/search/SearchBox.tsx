// The one search box, on the landing page, in the app, and in a sheet's header.
//
// It answers two questions from a single input, because to a person they are
// one question: "who is at this name" and "can I have it". Existing giftros
// come back as rows you open; if what you typed is a free handle, claiming it
// is the last row rather than a separate form. Nothing here needs a wallet —
// searching and reading are public, and only /new asks anyone to connect.
//
// Results are a page, not a fixed eight: the API returns a total and the panel
// offers "load more" until it is exhausted. Kind and sort are server-side too,
// so the filters narrow the count rather than the rows already on screen.

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowRight, Loader2, Search, Sparkles, X } from '../icons'
import { Avatar } from '../sheet/avatar'
import { SkeletonRows } from '../ui/Skeleton'
import { useToast } from '../feedback/toast-context'
import { api, type ApiResult } from '../../lib/api/client'
import { useHandleCheck, type HandleCheckState } from '../../hooks/useHandleCheck'
import { HANDLE_REJECTION_MESSAGES } from '../../lib/validation/handle'

type SearchHit = {
  handle: string
  displayName: string
  title: string | null
  kind: 'USER' | 'ORG'
  seed: number | null
}

type SearchPayload = {
  results: SearchHit[]
  total: number
  page: number
  pageSize: number
  pageCount: number
  /** Present only when a badge filter resolved: what the chip should say. */
  filters?: {
    badge: { id: string; name: string; kind: string; issuerHandle: string }
  }
}

type Meta = Pick<SearchPayload, 'total' | 'page' | 'pageCount'>

const KIND_OPTIONS = ['ALL', 'USER', 'ORG'] as const
type KindOption = (typeof KIND_OPTIONS)[number]

// F-052: the same closed set the schema's CHECK enforces, with the blank as
// "no filter". Labels are lower-case because they read as a filter, not a claim.
const AVAILABILITY_OPTIONS = [
  { value: '', label: 'any availability' },
  { value: 'OPEN_TO_WORK', label: 'open to work' },
  { value: 'HIRING', label: 'hiring' },
  { value: 'OPEN_TO_COLLAB', label: 'open to collab' },
  { value: 'MENTORING', label: 'mentoring' },
] as const

// F-048: kinds come from the badge taxonomy; the template filter has no list
// here because there can be thousands of them -- /badges is where you pick one,
// and the URL carries it in.
const BADGE_KIND_OPTIONS = [
  { value: '', label: 'any badge' },
  { value: 'AWARD', label: 'award' },
  { value: 'MEMBERSHIP', label: 'membership' },
  { value: 'ATTENDANCE', label: 'attendance' },
] as const

const SORT_OPTIONS = [
  { value: 'relevance', label: 'relevance' },
  { value: 'newest', label: 'newest' },
  { value: 'handle', label: 'a–z' },
] as const
type SortOption = (typeof SORT_OPTIONS)[number]['value']

/** A row you can land on with the arrow keys — a result, or the claim offer. */
type Row = { kind: 'hit'; hit: SearchHit } | { kind: 'claim'; handle: string }

const MAX_QUERY_LENGTH = 64
const PAGE_SIZE = 8

const SIZES = {
  md: { input: 'py-2.5 pe-3 ps-9 text-[13px]', icon: 'start-3 h-3.5 w-3.5' },
  lg: { input: 'py-3.5 pe-4 ps-11 text-[15px]', icon: 'start-4 h-4 w-4' },
  xl: { input: 'py-5 pe-4 ps-14 text-[17px]', icon: 'start-5 h-5 w-5' },
} as const

// The box sits on a near-black page, so a translucent field disappeared into
// it. It gets a surface lighter than the page, a border you can actually see,
// and a permanent gradient halo — the one input on the page is allowed to be
// the loudest thing on it.
const FIELD =
  'cut-sm relative w-full border border-white/25 bg-[#0c0c18] font-data text-white ' +
  'transition placeholder:text-white/55 hover:border-white/40 focus:border-aqua-500 ' +
  'focus:shadow-[0_0_0_1px_#00f5d4]'

const KIND_BADGE: Record<SearchHit['kind'], string> = {
  USER: 'border-aqua-500/40 text-aqua-500',
  ORG: 'border-lavender-500/40 text-lavender-500',
}

const chipClass = (pressed: boolean) =>
  `cut-sm inline-flex min-h-9 items-center border px-2 font-display text-[9px] tracking-[0.18em] transition ${
    pressed
      ? 'border-aqua-500/45 bg-aqua-500/12 text-aqua-500'
      : 'border-white/10 bg-black/30 text-white/45 hover:text-white/75'
  }`

/** The compact select shared by sort and the two filter dropdowns. */
const SELECT_CLASS =
  'cut-sm min-h-9 border border-white/10 bg-black/30 px-1.5 font-data text-[10px] text-white/70 outline-none transition focus:border-aqua-500/45'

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
  const [meta, setMeta] = useState<Meta | null>(null)
  const [kind, setKind] = useState<KindOption>('ALL')
  const [sort, setSort] = useState<SortOption>('relevance')
  // F-048/F-052/F-053. Availability and badge kind are picks; a badge template
  // and a location arrive in the URL from /badges and /places, so they are
  // shown as dismissible chips instead of lists this box would have to fetch.
  const [availability, setAvailability] = useState('')
  const [badgeKind, setBadgeKind] = useState('')
  const [badgeFilter, setBadgeFilter] = useState<string | null>(null)
  const [badgeName, setBadgeName] = useState('')
  const [locationFilter, setLocationFilter] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const [dismissed, setDismissed] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  // F-045: the inline "keep this search" row. The name is asked for only once
  // the query exists, and the API is what decides whether there is a wallet.
  const [saveOpen, setSaveOpen] = useState(false)
  const [saveName, setSaveName] = useState('')
  const [saveBusy, setSaveBusy] = useState(false)
  const [saveNote, setSaveNote] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  // The key of the request the panel currently represents. A response for an
  // older query (or an older kind/sort) is dropped rather than painted.
  const requestKeyRef = useRef('')
  // Page 2, fetched on intent (hovering or focusing "load more") rather than
  // eagerly, so a search nobody expands still costs one request. Keyed by the
  // full URL, so a stale entry can never answer a different query.
  const moreCacheRef = useRef(new Map<string, Promise<ApiResult<SearchPayload>>>())
  // Profiles whose HTML has already been prefetched. A Set rather than a DOM
  // query: a prefetch link is appended once and then left alone.
  const prefetchedRef = useRef(new Set<string>())
  const id = useId()
  const [check] = useHandleCheck(query)
  const toast = useToast()

  // Astro's own prefetch script binds its hover strategy to the anchors that
  // exist at page load, so a result rendered after a search would never get
  // one. This is the small fallback for exactly those links: a <link
  // rel="prefetch"> the browser fetches at idle priority, deduped per handle.
  // Focus is covered too, so keyboard navigation warms the same page.
  const prefetchProfile = (handle: string) => {
    if (typeof document === 'undefined') return
    const href = `/${encodeURIComponent(handle)}`
    if (prefetchedRef.current.has(href)) return
    prefetchedRef.current.add(href)
    const link = document.createElement('link')
    link.rel = 'prefetch'
    link.href = href
    link.as = 'document'
    document.head.appendChild(link)
  }

  // A saved search opens as /app?q=…&kind=…&sort=…, and /badges or /places link
  // here with a badge or a location. In an effect rather than the initial
  // state: this component also renders on the server, where there is no window.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const q = params.get('q') ?? ''
    const availabilityParam = params.get('availability') ?? ''
    const badgeKindParam = params.get('badgeKind') ?? ''
    const badgeParam = params.get('badge') ?? ''
    const locationParam = params.get('location') ?? ''
    if (!q && !availabilityParam && !badgeKindParam && !badgeParam && !locationParam) return

    // Deferred rather than set synchronously: an effect that sets state on
    // every run is a render loop waiting to happen.
    void Promise.resolve().then(() => {
      setQuery(q.slice(0, MAX_QUERY_LENGTH))
      const k = params.get('kind')
      if (KIND_OPTIONS.includes(k as KindOption)) setKind(k as KindOption)
      const s = params.get('sort')
      if (SORT_OPTIONS.some((option) => option.value === s)) setSort(s as SortOption)
      if (AVAILABILITY_OPTIONS.some((option) => option.value === availabilityParam)) {
        setAvailability(availabilityParam)
      }
      if (BADGE_KIND_OPTIONS.some((option) => option.value === badgeKindParam)) {
        setBadgeKind(badgeKindParam)
      }
      if (badgeParam) setBadgeFilter(badgeParam)
      if (locationParam) setLocationFilter(locationParam)
    })
  }, [])

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    const trimmed = query.trim()
    const key = [
      trimmed,
      kind,
      sort,
      availability,
      badgeKind,
      badgeFilter ?? '',
      locationFilter ?? '',
    ].join('\u0000')
    requestKeyRef.current = key
    // A new query invalidates every prefetched page: they are keyed by URL, so
    // they could never be served, but keeping them only grows the map.
    moreCacheRef.current.clear()

    if (!trimmed) {
      // Deferred rather than set synchronously: an effect that sets state on
      // every run is a render loop waiting to happen.
      void Promise.resolve().then(() => {
        if (!cancelled) {
          setHits(null)
          setMeta(null)
        }
      })
      return () => {
        cancelled = true
      }
    }

    const timer = setTimeout(() => {
      void (async () => {
        const params = new URLSearchParams({
          q: trimmed,
          kind,
          sort,
          page: '1',
          pageSize: String(PAGE_SIZE),
        })
        if (availability) params.set('availability', availability)
        if (badgeKind) params.set('badgeKind', badgeKind)
        if (badgeFilter) params.set('badge', badgeFilter)
        if (locationFilter) params.set('location', locationFilter)

        const result = await api.get<SearchPayload>(`/api/search?${params}`, {
          signal: controller.signal,
        })
        if (cancelled || requestKeyRef.current !== key) return
        if (!result.ok) {
          setHits([])
          setMeta(null)
          return
        }
        setHits(result.value.results)
        setBadgeName(result.value.filters?.badge.name ?? '')
        setMeta({
          total: result.value.total,
          page: result.value.page,
          pageCount: result.value.pageCount,
        })
      })()
    }, 250)

    return () => {
      cancelled = true
      clearTimeout(timer)
      // Superseded keystrokes stop costing a request and a response body.
      controller.abort()
    }
  }, [query, kind, sort, availability, badgeKind, badgeFilter, locationFilter])

  /** The next page's URL, or null when there is nothing more to load. */
  const nextPageUrl = (): string | null => {
    const trimmed = query.trim()
    if (!trimmed || !meta || meta.page >= meta.pageCount) return null
    const params = new URLSearchParams({
      q: trimmed,
      kind,
      sort,
      page: String(meta.page + 1),
      pageSize: String(PAGE_SIZE),
    })
    if (availability) params.set('availability', availability)
    if (badgeKind) params.set('badgeKind', badgeKind)
    if (badgeFilter) params.set('badge', badgeFilter)
    if (locationFilter) params.set('location', locationFilter)
    return `/api/search?${params}`
  }

  /**
   * Intent, not eagerness: the request starts when a pointer or a focus lands
   * on "load more", so the common case -- a search that is read and left --
   * still sends exactly one request.
   */
  const prefetchMore = () => {
    const url = nextPageUrl()
    if (!url || moreCacheRef.current.has(url)) return
    moreCacheRef.current.set(url, api.get<SearchPayload>(url))
  }

  const loadMore = () => {
    const url = nextPageUrl()
    if (!url || loadingMore) return

    const key = requestKeyRef.current
    setLoadingMore(true)
    void (async () => {
      const prefetched = moreCacheRef.current.get(url)
      moreCacheRef.current.delete(url)
      const result = prefetched ? await prefetched : await api.get<SearchPayload>(url)
      setLoadingMore(false)
      if (requestKeyRef.current !== key || !result.ok) return

      setHits((current) => {
        const seen = new Set((current ?? []).map((hit) => hit.handle))
        return [...(current ?? []), ...result.value.results.filter((hit) => !seen.has(hit.handle))]
      })
      setMeta({
        total: result.value.total,
        page: result.value.page,
        pageCount: result.value.pageCount,
      })
    })()
  }

  const save = async () => {
    const name = saveName.trim()
    if (!name || !query.trim()) return

    setSaveBusy(true)
    setSaveNote('')
    const result = await api.post<{ id: string }>('/api/saved-searches', {
      name,
      query: query.trim(),
      kind,
      sort,
    })
    setSaveBusy(false)

    if (!result.ok) {
      setSaveNote(
        result.error.status === 401
          ? 'sign in to save'
          : result.error.status === 409
            ? 'that name is taken'
            : result.error.message,
      )
      return
    }

    setSaveOpen(false)
    setSaveName('')
    setSaveNote('')
    toast('Search saved', 'success')
  }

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

  const activeIndex = rows.length ? Math.min(active, rows.length - 1) : -1
  const rowId = (index: number) => `${id}-row-${index}`

  // Arrow keys move the highlight through a scrollable panel, so the active row
  // has to be brought into view or the keyboard appears to stop working.
  useEffect(() => {
    if (activeIndex < 0) return
    document.getElementById(rowId(activeIndex))?.scrollIntoView?.({ block: 'nearest' })
    // rowId is derived from the stable useId value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex, id])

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
  const isActive = (index: number) => index === activeIndex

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
          type="search"
          value={query}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          maxLength={MAX_QUERY_LENGTH}
          autoFocus={autoFocus}
          aria-label="Search Giftro"
          aria-controls={showPanel ? `${id}-panel` : undefined}
          enterKeyHint="go"
          autoComplete="off"
          spellCheck={false}
          className={`${FIELD} ${SIZES[size].input}`}
        />
      </div>

      {/* The panel is overlaid rather than in flow: the app centres this box
          vertically, so a panel that took up space would shove the page around
          on every keystroke. */}
      {showPanel && (
        <div
          id={`${id}-panel`}
          role="region"
          aria-label="Search results"
          className="cut-sm absolute inset-x-0 top-full z-20 mt-2 max-h-[70vh] overflow-y-auto border border-white/18 bg-[#0a0a14] text-start shadow-[0_18px_50px_-20px_#000]"
        >
          <div className="flex flex-wrap items-center gap-1.5 border-b border-white/10 px-2 py-2">
            {KIND_OPTIONS.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={kind === option}
                onClick={() => {
                  setKind(option)
                  setActive(0)
                }}
                className={chipClass(kind === option)}
              >
                {option}
              </button>
            ))}
            <span className="flex-1" />
            {query.trim().length > 0 && !saveOpen && (
              <button
                type="button"
                onClick={() => {
                  setSaveOpen(true)
                  setSaveNote('')
                }}
                className={chipClass(false)}
              >
                SAVE
              </button>
            )}
            <label className="flex items-center gap-1 font-data text-[10px] text-white/55">
              <span className="sr-only">Sort results</span>
              <select
                value={sort}
                onChange={(event) => {
                  setSort(event.target.value as SortOption)
                  setActive(0)
                }}
                className={SELECT_CLASS}
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value} className="bg-[#0a0a14]">
                    sort: {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 border-b border-white/10 px-2 py-1.5">
            <label className="flex items-center gap-1 font-data text-[10px] text-white/55">
              <span className="sr-only">Filter by availability</span>
              <select
                value={availability}
                onChange={(event) => {
                  setAvailability(event.target.value)
                  setActive(0)
                }}
                className={SELECT_CLASS}
              >
                {AVAILABILITY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value} className="bg-[#0a0a14]">
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-1 font-data text-[10px] text-white/55">
              <span className="sr-only">Filter by badge kind</span>
              <select
                value={badgeKind}
                onChange={(event) => {
                  setBadgeKind(event.target.value)
                  setActive(0)
                }}
                className={SELECT_CLASS}
              >
                {BADGE_KIND_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value} className="bg-[#0a0a14]">
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            {badgeFilter && (
              <button
                type="button"
                onClick={() => {
                  setBadgeFilter(null)
                  setBadgeName('')
                }}
                title="Clear the badge filter"
                className={chipClass(true)}
              >
                BADGE: {badgeName || badgeFilter.slice(0, 8)}
                <X className="ms-1 h-2.5 w-2.5" />
              </button>
            )}

            {locationFilter && (
              <button
                type="button"
                onClick={() => setLocationFilter(null)}
                title="Clear the location filter"
                className={chipClass(true)}
              >
                AT: {locationFilter}
                <X className="ms-1 h-2.5 w-2.5" />
              </button>
            )}
          </div>

          {(saveOpen || saveNote) && (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-white/10 px-2 py-1.5">
              {saveOpen ? (
                <>
                  <input
                    autoFocus
                    value={saveName}
                    onChange={(event) => setSaveName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        void save()
                      }
                      if (event.key === 'Escape') {
                        event.stopPropagation()
                        setSaveOpen(false)
                      }
                    }}
                    placeholder="name this search"
                    maxLength={40}
                    aria-label="Saved search name"
                    className="cut-sm min-h-9 min-w-0 flex-1 border border-white/12 bg-black/40 px-2 font-data text-[10px] text-white transition placeholder:text-white/55 focus:border-aqua-500"
                  />
                  <button
                    type="button"
                    onClick={() => void save()}
                    disabled={saveBusy || saveName.trim().length === 0}
                    className="cut-sm inline-flex min-h-9 items-center border border-aqua-500/40 bg-aqua-500/10 px-2 font-display text-[9px] tracking-[0.16em] text-aqua-500 transition enabled:hover:bg-aqua-500/20 disabled:opacity-30"
                  >
                    {saveBusy ? 'SAVING' : 'SAVE'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSaveOpen(false)}
                    aria-label="Cancel saving"
                    className="flex h-9 w-9 items-center justify-center text-white/45 transition hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </>
              ) : (
                <span className="font-data text-[10px] text-white/45">{saveNote}</span>
              )}
            </div>
          )}

          {hits === null ? (
            <div className="px-3 py-2" aria-busy="true">
              <SkeletonRows rows={2} />
            </div>
          ) : (
            <>
              {rows.map((row, index) =>
                row.kind === 'hit' ? (
                  <a
                    key={`hit-${row.hit.handle}`}
                    id={rowId(index)}
                    href={`/${row.hit.handle}`}
                    aria-label={`Open ${row.hit.displayName}'s giftro at ${row.hit.handle}`}
                    aria-current={isActive(index) ? 'true' : undefined}
                    onMouseEnter={() => {
                      setActive(index)
                      prefetchProfile(row.hit.handle)
                    }}
                    onFocus={() => {
                      setActive(index)
                      prefetchProfile(row.hit.handle)
                    }}
                    className={`group flex items-center gap-3 border-b border-white/8 px-3 py-2.5 transition last:border-b-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-aqua-500 ${
                      isActive(index) ? 'bg-white/6' : ''
                    }`}
                  >
                    <Avatar
                      seed={row.hit.seed ?? 0}
                      level={1}
                      pct={0}
                      size="h-9 w-9"
                      label={null}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate font-display text-[12px] font-semibold text-white">
                          {row.hit.displayName}
                        </span>
                        <span
                          className={`inline-flex shrink-0 items-center border px-1.5 py-0.5 font-display text-[8px] tracking-[0.18em] ${KIND_BADGE[row.hit.kind]}`}
                        >
                          {row.hit.kind}
                        </span>
                      </span>
                      <span className="block truncate font-data text-[10px] text-white/55">
                        giftro.fun/{row.hit.handle}
                        {row.hit.title && <span className="text-white/55"> · {row.hit.title}</span>}
                      </span>
                    </span>
                    <span
                      className={`shrink-0 font-data text-[9px] tracking-[0.16em] transition ${
                        isActive(index) ? 'text-aqua-500' : 'text-white/30'
                      }`}
                    >
                      VIEW
                    </span>
                    <ArrowRight
                      className={`h-3.5 w-3.5 shrink-0 transition rtl:rotate-180 ${
                        isActive(index) ? 'text-white/60' : 'text-white/55'
                      }`}
                    />
                  </a>
                ) : (
                  <button
                    key="claim"
                    id={rowId(index)}
                    type="button"
                    onClick={() => claim(row.handle)}
                    onMouseEnter={() => setActive(index)}
                    onFocus={() => setActive(index)}
                    className={`flex w-full items-center gap-3 border-t border-aqua-500/20 px-3 py-2.5 text-start transition first:border-t-0 ${
                      isActive(index) ? 'bg-aqua-500/12' : 'bg-aqua-500/5'
                    }`}
                  >
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-aqua-500" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-display text-[11px] tracking-[0.16em] text-aqua-500">
                        CLAIM giftro.fun/{row.handle}
                      </span>
                      <span className="block font-data text-[10px] text-white/55">
                        nobody has this one
                      </span>
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-aqua-500 rtl:rotate-180" />
                  </button>
                ),
              )}

              {rows.length === 0 && (
                <EmptyLine
                  query={query}
                  check={check}
                  filtered={
                    kind !== 'ALL' ||
                    availability !== '' ||
                    badgeKind !== '' ||
                    badgeFilter !== null ||
                    locationFilter !== null
                  }
                  onClear={() => {
                    setKind('ALL')
                    setAvailability('')
                    setBadgeKind('')
                    setBadgeFilter(null)
                    setLocationFilter(null)
                  }}
                />
              )}

              {meta && (
                <div className="flex items-center justify-between gap-2 border-t border-white/8 px-3 py-2 font-data text-[10px] text-white/55">
                  <span aria-live="polite">
                    {meta.total === 0
                      ? 'no matches'
                      : `${hits.length} of ${meta.total}`}
                  </span>
                  {meta.page < meta.pageCount ? (
                    <button
                      type="button"
                      onClick={loadMore}
                      onMouseEnter={prefetchMore}
                      onFocus={prefetchMore}
                      disabled={loadingMore}
                      className="inline-flex min-h-9 items-center gap-1 text-aqua-500 transition hover:text-white disabled:opacity-50"
                    >
                      {loadingMore && <Loader2 className="h-3 w-3 animate-spin" />}
                      load more
                    </button>
                  ) : (
                    <span>
                      page {meta.page} / {Math.max(1, meta.pageCount)}
                    </span>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Zero results is three different situations. A handle still being checked is
 * not "nothing found" yet, a query that could never be a handle should not be
 * told about the handle charset, and an active filter is its own answer.
 */
function EmptyLine({
  query,
  check,
  filtered,
  onClear,
}: {
  query: string
  check: HandleCheckState
  filtered: boolean
  onClear: () => void
}) {
  if (check.status === 'checking') {
    return (
      <p className="flex items-center gap-1.5 px-3 py-3 font-data text-[11px] text-white/55">
        <Loader2 className="h-3 w-3 animate-spin" /> checking that handle…
      </p>
    )
  }

  const looksLikeAHandle = !/\s/.test(query.trim())
  const hint =
    check.status === 'invalid' && looksLikeAHandle
      ? `Not a usable handle — ${HANDLE_REJECTION_MESSAGES[check.reason].toLowerCase()}`
      : filtered
        ? 'No matches with that filter.'
        : 'Nobody here by that name yet.'

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-3 font-data text-[11px] text-white/55">
      <span className="min-w-0 flex-1">{hint}</span>
      {filtered && (
        <button
          type="button"
          onClick={onClear}
          className="inline-flex min-h-9 items-center text-aqua-500 transition hover:text-white"
        >
          clear the filters
        </button>
      )}
    </div>
  )
}
