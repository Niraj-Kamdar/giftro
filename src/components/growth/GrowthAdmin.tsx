// F-106 + F-114: the admin console for the growth surfaces.
//
// Two lists in one tab: curated featured placement and the launch waitlist.
// Both are plain tables -- the row counts are tiny and AG Grid is reserved for
// the profile grid -- and both talk to /api/admin/*, which src/middleware.ts
// already refuses without a verified Cloudflare Access identity.
//
// Featured is the one place where a placement is created, so the label
// (SPONSORED vs FEATURED) and the active toggle live here rather than being
// inferred from the profile.

import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api/client'
import { AlertTriangle, BadgeCheck, Loader2, Plus, Trash2 } from '../icons'

type Featured = {
  profileId: string
  handle: string
  displayName: string
  title: string | null
  blurb: string | null
  sort: number
  sponsored: boolean
  active: boolean
  createdAt: string
}

type WaitlistEntry = {
  id: string
  email: string | null
  wallet: string | null
  note: string | null
  createdAt: string
}

const fieldClass =
  'cut-sm w-full border border-white/12 bg-black/40 px-2.5 py-2 font-data text-[12px] text-white placeholder-white/55 transition focus:border-aqua-500'

function ErrorLine({ message }: { message: string }) {
  return (
    <p className="cut-sm flex items-center gap-2 border border-pink-500/35 bg-pink-500/8 px-3 py-2 font-data text-[11px] text-pink-500">
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {message}
    </p>
  )
}

export function GrowthAdmin() {
  const [tab, setTab] = useState<'FEATURED' | 'WAITLIST'>('FEATURED')
  const [error, setError] = useState('')

  /* ── Featured ─────────────────────────────────────────────────────── */

  const [featured, setFeatured] = useState<Featured[] | null>(null)
  const [handle, setHandle] = useState('')
  const [blurb, setBlurb] = useState('')
  const [sort, setSort] = useState('0')
  const [sponsored, setSponsored] = useState(false)
  const [busy, setBusy] = useState(false)

  const loadFeatured = useCallback(() => {
    api.get<{ featured: Featured[] }>('/api/admin/featured').then((result) => {
      if (result.ok) setFeatured(result.value.featured)
      else setError(result.error.message)
    })
  }, [])

  useEffect(loadFeatured, [loadFeatured])

  const addFeatured = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    const result = await api.post<Featured>('/api/admin/featured', {
      handle,
      blurb: blurb.trim() || null,
      sort: Number(sort) || 0,
      sponsored,
      active: true,
    })
    if (result.ok) {
      setHandle('')
      setBlurb('')
      setSort('0')
      setSponsored(false)
      loadFeatured()
    } else {
      setError(result.error.message)
    }
    setBusy(false)
  }

  const patchFeatured = async (entry: Featured, patch: Partial<Featured>) => {
    setError('')
    const result = await api.patch<Featured>(`/api/admin/featured/${entry.profileId}`, patch)
    if (result.ok) loadFeatured()
    else setError(result.error.message)
  }

  const removeFeatured = async (entry: Featured) => {
    setError('')
    const result = await api.delete(`/api/admin/featured/${entry.profileId}`)
    if (result.ok) loadFeatured()
    else setError(result.error.message)
  }

  /* ── Waitlist ─────────────────────────────────────────────────────── */

  const [waitlist, setWaitlist] = useState<{ entries: WaitlistEntry[]; total: number } | null>(null)
  const [waitlistError, setWaitlistError] = useState('')

  useEffect(() => {
    if (tab !== 'WAITLIST') return
    let cancelled = false
    api.get<{ entries: WaitlistEntry[]; total: number }>('/api/admin/waitlist?limit=500').then(
      (result) => {
        if (cancelled) return
        if (result.ok) setWaitlist(result.value)
        else setWaitlistError(result.error.message)
      },
    )
    return () => {
      cancelled = true
    }
  }, [tab])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {(['FEATURED', 'WAITLIST'] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={tab === option}
            onClick={() => setTab(option)}
            className={`cut-sm border px-3 py-1.5 font-display text-[10px] tracking-[0.18em] transition ${
              tab === option
                ? 'border-aqua-500/45 bg-aqua-500/12 text-aqua-500'
                : 'border-white/10 bg-black/30 text-white/45 hover:text-white/75'
            }`}
          >
            {option}
          </button>
        ))}
      </div>

      {error && <ErrorLine message={error} />}

      {tab === 'FEATURED' && (
        <>
          <div className="slab cut-sm space-y-2 p-4">
            <p className="font-display text-[10px] tracking-[0.2em] text-white/55">
              PLACE A PROFILE
            </p>
            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto_auto]">
              <input
                value={handle}
                onChange={(event) => setHandle(event.target.value)}
                placeholder="handle"
                aria-label="Profile handle"
                className={fieldClass}
              />
              <input
                value={blurb}
                onChange={(event) => setBlurb(event.target.value)}
                placeholder="one line of why (optional)"
                maxLength={140}
                aria-label="Placement blurb"
                className={fieldClass}
              />
              <input
                value={sort}
                onChange={(event) => setSort(event.target.value)}
                inputMode="numeric"
                aria-label="Sort order"
                className={`${fieldClass} sm:w-20`}
              />
              <button
                type="button"
                onClick={addFeatured}
                disabled={busy || !handle.trim()}
                className="cut-sm flex items-center justify-center gap-1.5 bg-gradient-to-r from-aqua-500 via-sky-500 to-lavender-500 px-3 py-2 font-display text-[10px] font-semibold tracking-[0.18em] text-black transition hover:brightness-110 disabled:opacity-35"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                ADD
              </button>
            </div>
            <label className="flex items-center gap-2 font-data text-[11px] text-white/55">
              <input
                type="checkbox"
                checked={sponsored}
                onChange={(event) => setSponsored(event.target.checked)}
              />
              paid placement — the strip will label it SPONSORED
            </label>
          </div>

          {!featured ? (
            <p className="flex items-center gap-2 font-data text-[11px] text-white/40">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
            </p>
          ) : featured.length === 0 ? (
            <p className="cut-sm border border-white/10 bg-black/30 px-4 py-6 text-center font-data text-[11px] text-white/35">
              Nothing featured yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {featured.map((entry) => (
                <li key={entry.profileId} className="slab cut-sm flex flex-wrap items-center gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={`/${entry.handle}`}
                        className="font-display text-[13px] font-semibold tracking-tight text-white/90 hover:text-white"
                      >
                        {entry.displayName}
                      </a>
                      <span className="font-data text-[10px] text-white/55">@{entry.handle}</span>
                      <span className="cut-sm border border-white/15 px-1.5 py-0.5 font-display text-[8px] tracking-[0.16em] text-white/45">
                        SORT {entry.sort}
                      </span>
                    </div>
                    {entry.blurb && (
                      <p className="mt-0.5 truncate text-[12px] text-white/50">{entry.blurb}</p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => patchFeatured(entry, { sponsored: !entry.sponsored })}
                    className={`cut-sm border px-2 py-1 font-display text-[9px] tracking-[0.16em] transition ${
                      entry.sponsored
                        ? 'border-banana-500/40 bg-banana-500/10 text-banana-500'
                        : 'border-white/15 text-white/45 hover:text-white/70'
                    }`}
                  >
                    {entry.sponsored ? 'SPONSORED' : 'FEATURED'}
                  </button>

                  <button
                    type="button"
                    onClick={() => patchFeatured(entry, { active: !entry.active })}
                    className={`cut-sm border px-2 py-1 font-display text-[9px] tracking-[0.16em] transition ${
                      entry.active
                        ? 'border-aqua-500/40 bg-aqua-500/10 text-aqua-500'
                        : 'border-white/15 text-white/45 hover:text-white/70'
                    }`}
                  >
                    {entry.active ? 'ACTIVE' : 'HIDDEN'}
                  </button>

                  <button
                    type="button"
                    onClick={() => removeFeatured(entry)}
                    aria-label={`Remove ${entry.handle} from featured`}
                    className="cut-sm border border-white/10 p-1.5 text-white/45 transition hover:border-pink-500/40 hover:text-pink-500"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {tab === 'WAITLIST' && (
        <>
          {waitlistError && <ErrorLine message={waitlistError} />}
          {!waitlist ? (
            <p className="flex items-center gap-2 font-data text-[11px] text-white/40">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
            </p>
          ) : waitlist.entries.length === 0 ? (
            <p className="cut-sm border border-white/10 bg-black/30 px-4 py-6 text-center font-data text-[11px] text-white/35">
              Nobody on the list yet.
            </p>
          ) : (
            <>
              <p className="font-data text-[11px] text-white/55">
                {waitlist.total} {waitlist.total === 1 ? 'entry' : 'entries'} · newest first
              </p>
              <ul className="space-y-1.5">
                {waitlist.entries.map((entry) => (
                  <li
                    key={entry.id}
                    className="slab cut-sm flex flex-wrap items-baseline gap-x-3 gap-y-1 p-3"
                  >
                    <span className="font-data text-[12px] text-white/85">
                      {entry.email ?? entry.wallet}
                    </span>
                    <span className="cut-sm border border-white/15 px-1.5 py-0.5 font-display text-[8px] tracking-[0.16em] text-white/45">
                      {entry.email ? 'EMAIL' : 'WALLET'}
                    </span>
                    {entry.note && (
                      <span className="min-w-0 flex-1 truncate text-[12px] text-white/50">
                        {entry.note}
                      </span>
                    )}
                    <time
                      dateTime={entry.createdAt}
                      className="ml-auto font-data text-[10px] text-white/35"
                    >
                      {entry.createdAt.slice(0, 10)}
                    </time>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      <p className="flex items-center gap-1.5 font-data text-[10px] leading-relaxed text-white/35">
        <BadgeCheck className="h-3 w-3 shrink-0" />
        Featured placement is reach, never trust: it does not change Aura, level, search
        rank or what a badge claims. The waitlist stores one contact per row and sends no
        email.
      </p>
    </div>
  )
}
