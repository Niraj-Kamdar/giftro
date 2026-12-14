// The two monetisation surfaces, honestly labelled.
//
// Buying creates a PENDING_PAYMENT record and a server-priced SOL quote; the
// payment dialog then asks the user's own wallet to sign one transfer. Nothing
// is applied until the server has verified that transfer on-chain: VOTEs join a
// budget only then, and bought Aura lands as provisional, vesting Aura.
//
// The panel never computes a price. It shows what the server quoted and posts
// back a signature, which the server checks against the chain itself.

import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api/client'
import { Field, PrimaryButton, SecondaryButton } from '../forms/controls'
import { AlertTriangle, Loader2, Plus, Zap } from '../icons'
import { PendingBadge } from './ProvisionalPanel'
import { PaymentDialog } from './PaymentDialog'
import type { PaymentTarget, PurchaseView, PurchasesView } from './types'
import { SkeletonText } from '../ui/Skeleton'

const cents = (value: number) =>
  value % 100 === 0 ? `$${value / 100}` : `$${(value / 100).toFixed(2)}`

type CreatedPurchase = {
  purchase: PurchaseView
  note: string
}

export function PurchasePanel() {
  const [data, setData] = useState<PurchasesView | null>(null)
  const [packs, setPacks] = useState('1')
  const [busy, setBusy] = useState<'VOTES' | 'VESTING_AURA' | null>(null)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [active, setActive] = useState<PaymentTarget | null>(null)

  const load = useCallback(async () => {
    const result = await api.get<PurchasesView>('/api/vouch/purchases')
    if (result.ok) setData(result.value)
    else setError(result.error.message)
  }, [])

  useEffect(() => {
    let cancelled = false
    void api.get<PurchasesView>('/api/vouch/purchases').then((result) => {
      if (cancelled) return
      if (result.ok) setData(result.value)
      else setError(result.error.message)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const targetOf = (purchase: PurchaseView, label: string): PaymentTarget | null => {
    if (!purchase.payment) return null
    return {
      id: purchase.id,
      label,
      priceCents: purchase.priceCents,
      payment: purchase.payment,
      verifyPath: `/api/vouch/purchases/${encodeURIComponent(purchase.id)}/verify`,
    }
  }

  const buy = async (kind: 'VOTES' | 'VESTING_AURA') => {
    setBusy(kind)
    setError('')
    setNote('')
    const count = Math.max(1, Number.parseInt(packs, 10) || 1)
    const result = await api.post<CreatedPurchase>('/api/vouch/purchases', { kind, packs: count })
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setNote(result.value.note)
    const target = targetOf(
      result.value.purchase,
      kind === 'VOTES'
        ? `${result.value.purchase.votes} VOTEs`
        : `${result.value.purchase.aura} Aura`,
    )
    if (target) setActive(target)
    else setError('The server did not quote a payment. Try again.')
  }

  if (!data && !error) {
    return (
      <p className="flex items-center gap-2 font-data text-[11px] text-white/40">
        <SkeletonText lines={2} />
      </p>
    )
  }

  const purchases = data?.purchases ?? []

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 className="font-display text-[12px] tracking-[0.2em] text-white/60">VOTES & AURA</h2>
        <span className="font-data text-[10px] text-white/35">
          paid in SOL by your own wallet · verified on-chain
        </span>
      </div>

      {data && (
        <>
          <Field label="PACKS" hint="one purchase at a time">
            <input
              value={packs}
              onChange={(event) => setPacks(event.target.value.replace(/[^0-9]/g, ''))}
              inputMode="numeric"
              maxLength={3}
              className="cut-sm w-24 border border-white/12 bg-black/40 px-3 py-2 font-data text-[13px] text-white focus:border-lavender-500"
            />
          </Field>

          <div className="grid gap-2 sm:grid-cols-2">
            <article className="cut-sm slab space-y-2 p-4">
              <h3 className="font-display text-[12px] tracking-[0.16em] text-aqua-500">
                EXTRA VOTES
              </h3>
              <p className="font-data text-[10px] leading-relaxed text-white/45">
                {data.menu.votes.packSize} VOTEs for {cents(data.menu.votes.priceCents)}. Spendable
                on others only, added to an open cycle after payment.
              </p>
              <PrimaryButton onClick={() => buy('VOTES')} disabled={busy !== null}>
                {busy === 'VOTES' ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> QUOTING
                  </>
                ) : (
                  <>
                    <Zap className="h-3.5 w-3.5" /> BUY VOTES
                  </>
                )}
              </PrimaryButton>
            </article>

            <article className="cut-sm slab space-y-2 p-4">
              <h3 className="font-display text-[12px] tracking-[0.16em] text-banana-500">
                VESTING AURA
              </h3>
              <p className="font-data text-[10px] leading-relaxed text-white/45">
                {data.menu.vestingAura.packSize} Aura for {cents(data.menu.vestingAura.priceCents)}.
                Provisional for {data.menu.vestingAura.vestsOverDays} days and contestable while it
                vests.
              </p>
              <SecondaryButton onClick={() => buy('VESTING_AURA')} disabled={busy !== null}>
                {busy === 'VESTING_AURA' ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> QUOTING
                  </>
                ) : (
                  <>
                    <Plus className="h-3.5 w-3.5" /> BUY AURA
                  </>
                )}
              </SecondaryButton>
            </article>
          </div>
        </>
      )}

      {error && (
        <p className="flex items-center gap-2 font-data text-[11px] text-pink-500">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {error}
        </p>
      )}
      {note && <p className="font-data text-[11px] leading-relaxed text-banana-500">{note}</p>}

      {active && (
        <PaymentDialog
          target={active}
          onPaid={() => {
            setActive(null)
            void load()
          }}
          onClose={() => setActive(null)}
        />
      )}

      {purchases.length > 0 && (
        <div className="space-y-2">
          {purchases.map((purchase) => {
            const label =
              purchase.kind === 'VOTES' ? `${purchase.votes} VOTEs` : `${purchase.aura} Aura`
            const payable = purchase.status === 'PENDING_PAYMENT' && purchase.payment !== null

            return (
              <div
                key={purchase.id}
                className="cut-sm flex flex-wrap items-center gap-x-3 gap-y-1 border border-white/10 bg-black/30 px-3 py-2 font-data text-[11px]"
              >
                <span className="text-white/70">{label}</span>
                <span className="text-white/40">{cents(purchase.priceCents)}</span>
                <span className="flex-1" />
                {payable && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = targetOf(purchase, label)
                      if (target) setActive(target)
                    }}
                    className="cut-sm border border-aqua-500/40 bg-aqua-500/10 px-2 py-0.5 font-display text-[9px] tracking-[0.18em] text-aqua-500 transition hover:bg-aqua-500/20"
                  >
                    PAY
                  </button>
                )}
                <PendingBadge status={purchase.status} />
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
