// F-094: what the signed-in wallet holds on Solana.
//
// A small panel under the search box, not a wallet page: the interesting rows
// are the ones Giftro can name -- this profile's mint, badges this wallet was
// issued -- and everything else is listed as the chain reports it. The owner
// comes from the session cookie on the server; this component never sends one,
// and has no way to ask about a different wallet.
//
// Degrades quietly. An RPC that does not answer DAS is a temporary fact about
// the network, not something the person can fix, so it reads as one line of
// explanation instead of an error state.

import { useEffect, useState } from 'react'
import { ExternalLink, Wallet } from '../icons'
import { Panel } from '../sheet/ui'
import { api } from '../../lib/api/client'
import { EmptyState } from '../ui/EmptyState'
import { SkeletonText } from '../ui/Skeleton'
import type { OwnedAsset, OwnedAssetsView } from '../../lib/api/assets'

const KIND_CLASS: Record<OwnedAsset['kind'], string> = {
  PROFILE: 'border-aqua-500/40 bg-aqua-500/8 text-aqua-500',
  BADGE: 'border-banana-500/40 bg-banana-500/8 text-banana-500',
  OTHER: 'border-white/12 bg-black/30 text-white/55',
}

const short = (value: string): string =>
  value.length > 12 ? `${value.slice(0, 4)}…${value.slice(-4)}` : value

export function OwnedAssets({ address }: { address: string }) {
  const [view, setView] = useState<OwnedAssetsView | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false

    void api.get<OwnedAssetsView>('/api/account/assets').then((result) => {
      if (cancelled) return
      if (result.ok) setView(result.value)
      else setError(result.error.message)
    })

    return () => {
      cancelled = true
    }
  }, [address])

  return (
    <Panel accent="sky" className="mx-auto max-w-md" bodyClass="p-4">
      <div className="flex items-center gap-2">
        <Wallet className="h-3.5 w-3.5 text-sky-500" />
        <span className="font-display text-[10px] tracking-[0.2em] text-white/80">
          ON-CHAIN HOLDINGS
        </span>
        <span className="flex-1" />
        <span className="font-data text-[9px] text-white/40">{short(address)}</span>
      </div>

      {error ? (
        <p className="mt-3 font-data text-[10px] leading-relaxed text-pink-500">{error}</p>
      ) : view === null ? (
        <div className="mt-3" aria-busy="true">
          <SkeletonText lines={2} />
        </div>
      ) : !view.available ? (
        <p className="mt-3 font-data text-[10px] leading-relaxed text-white/55">
          {view.reason === 'DAS_UNAVAILABLE'
            ? 'Solana is not answering right now. Your sheet and badges are safe in Giftro’s own records; this list comes back when the RPC does.'
            : 'On-chain reads are not configured on this deployment. Nothing is lost — this panel only mirrors the chain.'}
        </p>
      ) : view.assets.length === 0 ? (
        <EmptyState
          title="NOTHING ON-CHAIN YET"
          action={{ label: 'BROWSE BADGES', href: '/badges' }}
        >
          Minting a giftro or claiming a badge puts an asset here.
        </EmptyState>
      ) : (
        <div className="mt-3 space-y-1.5">
          {view.assets.map((asset) => {
            const external = asset.href.startsWith('http')
            return (
              <a
                key={asset.id}
                href={asset.href}
                target={external ? '_blank' : undefined}
                rel={external ? 'noreferrer noopener' : undefined}
                className="cut-sm flex min-h-10 items-center gap-2 border border-white/10 bg-black/30 px-2.5 py-1.5 transition hover:border-white/25"
              >
                <span
                  className={`cut-sm shrink-0 border px-1.5 py-0.5 font-display text-[8px] tracking-[0.16em] ${KIND_CLASS[asset.kind]}`}
                >
                  {asset.kind}
                </span>
                <span className="min-w-0 flex-1 truncate font-data text-[11px] text-white/70">
                  {asset.name}
                </span>
                <span className="shrink-0 font-data text-[9px] text-white/40">
                  {asset.handle ? `@${asset.handle}` : short(asset.id)}
                </span>
                <ExternalLink className="h-3 w-3 shrink-0 text-white/40" />
              </a>
            )
          })}
          {view.total > view.assets.length && (
            <p className="font-data text-[9px] text-white/40">
              showing {view.assets.length} of {view.total}
            </p>
          )}
        </div>
      )}
    </Panel>
  )
}
