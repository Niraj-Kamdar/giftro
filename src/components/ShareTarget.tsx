// F-137: what the share target page shows once Android (or any browser that
// honours the manifest) hands us a title, text or URL.
//
// The decision itself is in `lib/share-target.ts`; this only reads the query
// string and draws the choices. It has to read `window.location` because the
// page is static: a shared URL differs per request, so there is nothing for
// the build to render.

import { useMemo } from 'react'
import { ArrowRight, ArrowUpRight, Search, User } from '../icons'
import {
  shareDestinations,
  type SharedInput,
  type ShareDestination,
} from '../lib/share-target'

const KIND_ICON: Record<ShareDestination['kind'], typeof ArrowRight> = {
  open: ArrowUpRight,
  search: Search,
  claim: User,
}

function sharedFromLocation(): SharedInput {
  if (typeof window === 'undefined') return {}
  const params = new URLSearchParams(window.location.search)
  return {
    title: params.get('title'),
    text: params.get('text'),
    url: params.get('url'),
  }
}

export function ShareTarget() {
  const shared = useMemo(() => sharedFromLocation(), [])
  const destinations = useMemo(() => shareDestinations(shared), [shared])

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#04040a] px-4 py-10 text-white">
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="deco-grid absolute inset-0" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_25%,#04040a_92%)]" />
      </div>

      <main className="relative z-10 mx-auto max-w-lg">
        <span className="cut-sm inline-flex items-center border border-aqua-500/35 bg-aqua-500/8 px-2.5 py-1 font-display text-[9px] tracking-[0.2em] text-aqua-500">
          SHARED WITH GIFTRO
        </span>
        <h1 className="mt-4 font-display text-2xl font-bold tracking-tight md:text-3xl">
          Where should this go?
        </h1>

        {(shared.title || shared.text || shared.url) && (
          <div className="cut-sm mt-5 border border-white/10 bg-black/30 p-3">
            {shared.title && (
              <p className="font-display text-[12px] text-white/85">{shared.title}</p>
            )}
            {shared.text && (
              <p className="mt-1 line-clamp-4 font-data text-[11px] leading-relaxed text-white/55">
                {shared.text}
              </p>
            )}
            {shared.url && (
              <p className="mt-1 truncate font-data text-[10px] text-aqua-500/80">{shared.url}</p>
            )}
          </div>
        )}

        <div className="mt-5 space-y-2">
          {destinations.map((destination) => {
            const Icon = KIND_ICON[destination.kind]
            return (
              <a
                key={destination.href}
                href={destination.href}
                className="cut-sm group flex min-h-14 items-center gap-3 border border-white/10 bg-black/30 px-3 py-2 transition hover:border-aqua-500/40 hover:bg-aqua-500/6"
              >
                <Icon className="h-4 w-4 shrink-0 text-aqua-500" />
                <span className="min-w-0 flex-1">
                  <span className="block font-display text-[11px] tracking-[0.14em] text-white">
                    {destination.label}
                  </span>
                  <span className="block truncate font-data text-[10px] text-white/45">
                    {destination.hint}
                  </span>
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-white/30 transition group-hover:text-aqua-500" />
              </a>
            )
          })}

          {destinations.length === 0 && (
            <p className="font-data text-[11px] text-white/55">
              Nothing came through with that share.{' '}
              <a href="/app" className="text-aqua-500 underline-offset-2 hover:underline">
                Search Giftro instead
              </a>
              .
            </p>
          )}
        </div>

        <p className="mt-8 font-data text-[10px] leading-relaxed text-white/35">
          Sharing a link to a Giftro sheet opens that sheet. Anything else is searchable, and a
          single handle offers to claim it.
        </p>
      </main>
    </div>
  )
}
