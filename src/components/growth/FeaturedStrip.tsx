// F-106: the featured strip on the landing page.
//
// The landing page is static, so this is a small island that fetches the
// curated list from /api/featured after it becomes visible. It renders
// nothing when the list is empty -- an empty "FEATURED" heading is worse than
// no heading -- and every card carries its label (SPONSORED or FEATURED)
// because placement must never look like an organic endorsement or a rank.

import { useEffect, useState } from 'react'
import { api } from '../../lib/api/client'
import { ArrowRight } from '../icons'

type Featured = {
  profileId: string
  handle: string
  displayName: string
  title: string | null
  kind: 'USER' | 'ORG'
  blurb: string | null
  sponsored: boolean
}

export function FeaturedStrip() {
  const [entries, setEntries] = useState<Featured[] | null>(null)

  useEffect(() => {
    let cancelled = false
    api.get<{ featured: Featured[] }>('/api/featured').then((result) => {
      if (!cancelled && result.ok) setEntries(result.value.featured)
    })
    return () => {
      cancelled = true
    }
  }, [])

  if (!entries || entries.length === 0) return null

  return (
    <section aria-labelledby="featured-heading" className="border-t border-white/8 py-10 md:py-14">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          id="featured-heading"
          className="font-display text-[11px] tracking-[0.2em] text-white/65"
        >
          FEATURED GIFTROS
        </h2>
        <span className="font-data text-[10px] text-white/55">
          CURATED · NEVER A TRUST SCORE
        </span>
      </div>

      <ul className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {entries.map((entry) => (
          <li key={entry.profileId}>
            <a
              href={`/${entry.handle}`}
              className="slab cut-sm group flex h-full flex-col p-4 transition hover:border-white/25"
            >
              <span className="flex items-center justify-between gap-2">
                <span
                  className={`cut-sm border px-1.5 py-0.5 font-display text-[8px] tracking-[0.18em] ${
                    entry.sponsored
                      ? 'border-banana-500/40 bg-banana-500/8 text-banana-500'
                      : 'border-white/15 bg-black/30 text-white/55'
                  }`}
                >
                  {entry.sponsored ? 'SPONSORED' : 'FEATURED'}
                </span>
                <span className="font-data text-[9px] text-white/55">{entry.kind}</span>
              </span>

              <span className="mt-3 font-display text-[14px] font-semibold tracking-tight text-white/90 group-hover:text-white">
                {entry.displayName}
              </span>
              <span className="font-data text-[10px] text-white/55">
                @{entry.handle}
                {entry.title ? ` · ${entry.title}` : ''}
              </span>
              {entry.blurb && (
                <span className="mt-2 line-clamp-2 text-[12px] leading-relaxed text-white/60">
                  {entry.blurb}
                </span>
              )}

              <span className="mt-auto flex items-center gap-1 pt-3 font-display text-[9px] tracking-[0.18em] text-aqua-500">
                OPEN <ArrowRight className="h-2.5 w-2.5" />
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}
