// F-103: the owner's referral readout.
//
// The code is allocated lazily by GET /api/referrals, so a profile that never
// opens this panel never has one. What is shown is the code, the link, and how
// many profiles it attributed -- no wallet of the invited person, no reward
// balance, because neither exists.

import { useEffect, useState } from 'react'
import { api } from '../../lib/api/client'
import { CopyButton } from './CopyButton'
import { SkeletonText } from '../ui/Skeleton'

type Summary = { code: string | null; count: number; handles: string[] }

export function ReferralPanel() {
  const [summary, setSummary] = useState<Summary | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    api.get<Summary>('/api/referrals').then((result) => {
      if (cancelled) return
      if (result.ok) setSummary(result.value)
      else setError(result.error.message)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const origin = typeof window === 'undefined' ? '' : window.location.origin
  const url = summary?.code ? `${origin}/ref/${summary.code}` : ''

  return (
    <section className="slab cut-sm p-4" aria-labelledby="referral-heading">
      <h2
        id="referral-heading"
        className="font-display text-[10px] tracking-[0.2em] text-white/55"
      >
        REFERRALS
      </h2>

      {error ? (
        <p className="mt-2 font-data text-[11px] text-pink-500">{error}</p>
      ) : !summary ? (
        <SkeletonText lines={2} className="mt-2" />
      ) : !summary.code ? (
        <p className="mt-2 font-data text-[11px] text-white/55">
          No code could be issued right now.
        </p>
      ) : (
        <>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="cut-sm border border-white/10 bg-black/40 px-2 py-1 font-data text-[12px] text-aqua-500">
              /ref/{summary.code}
            </code>
            <CopyButton text={url} />
          </div>

          <p className="mt-3 font-data text-[11px] leading-relaxed text-white/55">
            {summary.count === 0
              ? 'Nobody has joined through your code yet.'
              : `${summary.count} ${summary.count === 1 ? 'giftro' : 'giftros'} joined through you.`}
          </p>

          {summary.handles.length > 0 && (
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {summary.handles.map((handle) => (
                <li key={handle}>
                  <a
                    href={`/${handle}`}
                    className="cut-sm border border-white/10 px-1.5 py-0.5 font-data text-[10px] text-white/55 transition hover:text-white"
                  >
                    @{handle}
                  </a>
                </li>
              ))}
            </ul>
          )}

          <p className="mt-3 font-data text-[10px] leading-relaxed text-white/35">
            Attribution only. No reward is paid for a referral, and the code never
            touches Aura or rank.
          </p>
        </>
      )}
    </section>
  )
}
