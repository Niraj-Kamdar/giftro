// /claim: the recipient's side of issuance.
//
// A badge issued to a bare wallet waits as PENDING. This page is where that
// wallet proves it is the wallet (a SIWS session, same as everywhere else) and
// attaches the badge to its sheet. The code in ?code= is a shortcut to one
// badge, never a substitute for the wallet check.

import { useEffect, useState } from 'react'
import {
  WalletGateConnect,
  WalletGateLoading,
  WalletGateSignIn,
} from '../auth/WalletGate'
import { Field, FormError, PrimaryButton, TextInput } from '../forms/controls'
import { BadgeCheck, Check, Loader2 } from '../icons'
import { useWalletSession } from '../../hooks/useWalletSession'
import { api } from '../../lib/api/client'
import type { IssuedBadge } from '../../lib/db/badge'
import { WalletProvider } from '../providers/WalletProvider'
import { ErrorBoundary } from '../ui/ErrorBoundary'
import { ACCENT, Chip, Panel, PanelHead } from '../sheet/ui'

export function ClaimPanel() {
  return (
    <WalletProvider>
      <ErrorBoundary label="claim">
        <ClaimInner />
      </ErrorBoundary>
    </WalletProvider>
  )
}

function ClaimInner() {
  const {
    ready,
    connected,
    signedIn,
    signingIn,
    walletAddress,
    connect,
    signIn,
    switchWallet,
  } = useWalletSession()

  const [code, setCode] = useState(() =>
    typeof window === 'undefined'
      ? ''
      : (new URLSearchParams(window.location.search).get('code') ?? ''),
  )
  const [pending, setPending] = useState<IssuedBadge[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const load = async () => {
    const result = await api.get<{ badges: IssuedBadge[] }>('/api/badge/pending')
    if (result.ok) setPending(result.value.badges)
  }

  useEffect(() => {
    if (!signedIn) return
    // Inlined rather than calling `load` from the effect: the hook rule is
    // about a setState reachable synchronously from the effect body, and the
    // await is what keeps this in the "external system answered" half of the
    // pattern. `load` stays for the retry after a failed claim.
    let cancelled = false
    const run = async () => {
      const result = await api.get<{ badges: IssuedBadge[] }>('/api/badge/pending')
      if (!cancelled && result.ok) setPending(result.value.badges)
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [signedIn])

  const claimById = async (id: string) => {
    setBusy(true)
    setError('')
    setMessage('')
    const result = await api.post<{ id: string }>(`/api/badge/${id}/claim`, {})
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      // Another tab or device may have claimed it; resync before they retry.
      void load()
      return
    }
    setPending((rows) => rows.filter((row) => row.id !== id))
    setMessage('Claimed. It is on your sheet now.')
  }

  const claimByCode = async () => {
    setBusy(true)
    setError('')
    setMessage('')
    const result = await api.post<{ id: string }>('/api/badge/claim', { code })
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      void load()
      return
    }
    setPending((rows) => rows.filter((row) => row.id !== result.value.id))
    setMessage('Claimed. It is on your sheet now.')
  }

  if (!ready) return <WalletGateLoading />

  if (!signedIn) {
    return connected || signingIn ? (
      <WalletGateSignIn
        message="Verify the wallet this badge was issued to."
        address={walletAddress}
        onSignIn={signIn}
        onSwitchWallet={switchWallet}
        signingIn={signingIn}
      />
    ) : (
      <WalletGateConnect
        message="Connect the wallet a badge was issued to, then claim it."
        onConnect={connect}
      />
    )
  }

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#04040a] text-white">
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="deco-grid absolute inset-0" />
        <div className="deco-scan absolute inset-0 opacity-40" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_25%,#04040a_92%)]" />
      </div>

      <main className="relative z-10 mx-auto max-w-2xl px-4 py-12 md:px-6">
        <h1 className="font-display text-2xl font-bold tracking-tight md:text-3xl">
          CLAIM A BADGE
        </h1>
        <p className="mt-2 mb-7 text-[14px] leading-relaxed text-white/55">
          An org issues it, you claim it. Only the wallet it was issued to can
          claim it, and it lands on the sheet that wallet owns.
        </p>

        <Panel accent="banana" className="mb-4">
          <PanelHead
            icon={<BadgeCheck className="h-3.5 w-3.5" />}
            title="BY CODE"
            accent="banana"
          />
          <div className="space-y-4 p-4">
            <Field label="CLAIM CODE" hint="from the org that issued it">
              <TextInput
                value={code}
                onChange={(value) => setCode(value.toUpperCase())}
                maxLength={10}
                placeholder="ABCD2EFGH3"
              />
            </Field>
            {error && <FormError message={error} />}
            {message && (
              <p className="flex items-start gap-1.5 font-data text-[10px] text-aqua-500">
                <Check className="mt-px h-3 w-3 shrink-0" /> {message}
              </p>
            )}
            <PrimaryButton
              onClick={() => void claimByCode()}
              disabled={busy || code.trim().length === 0}
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <BadgeCheck className="h-3.5 w-3.5" />
              )}
              CLAIM BY CODE
            </PrimaryButton>
          </div>
        </Panel>

        <Panel accent="aqua">
          <PanelHead
            icon={<BadgeCheck className="h-3.5 w-3.5" />}
            title="WAITING FOR THIS WALLET"
            meta={`${pending.length}`}
            accent="aqua"
          />
          {pending.length === 0 ? (
            <p className="px-4 py-8 text-center font-data text-[11px] text-white/55">
              Nothing pending for this wallet. If an org gave you a code, use it
              above.
            </p>
          ) : (
            <ul className="divide-y divide-white/8">
              {pending.map((badge) => (
                <li key={badge.id} className="flex items-center gap-2 px-4 py-3">
                  <span
                    className="cut-sm flex h-8 w-8 shrink-0 items-center justify-center border"
                    style={{
                      color: ACCENT.banana,
                      borderColor: `color-mix(in srgb, ${ACCENT.banana} 35%, transparent)`,
                      background: `color-mix(in srgb, ${ACCENT.banana} 10%, transparent)`,
                    }}
                  >
                    <BadgeCheck className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-display text-[12px] tracking-[0.12em]">
                      {badge.templateName}
                    </div>
                    <div className="font-data text-[9px] text-white/55">
                      {badge.kind} · issued {badge.issuedAt.slice(0, 10)}
                    </div>
                  </div>
                  <Chip accent="banana">PENDING</Chip>
                  <PrimaryButton
                    className="!px-3 !py-1.5 !text-[10px]"
                    onClick={() => void claimById(badge.id)}
                    disabled={busy}
                  >
                    CLAIM
                  </PrimaryButton>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </main>
    </div>
  )
}
