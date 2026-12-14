// What the profile button opens: the wallet you are signed in as, the giftro
// it owns, and the way out.
//
// A modal rather than a dropdown because the same control sits in three
// different headers at three different widths, and a centred dialog is the one
// shape that does not have to know which.

import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Copy,
  Loader2,
  LogOut,
  Pencil,
  Sparkles,
  Wallet,
  X,
} from '../icons'
import { Avatar } from '../sheet/avatar'
import { Portal } from '../Portal'
import { PrimaryButton, SecondaryButton } from '../forms/controls'
import { NotificationPreferences } from '../notifications/NotificationPreferences'
import { useToast } from '../feedback/toast-context'
import { useFocusTrap } from '../../hooks/useFocusTrap'
import { avatarSeed, profileUrl } from '../../lib/sheet/view'
import type { Profile } from '../../lib/db/profile'

function CopyableAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState(false)
  const toast = useToast()

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1600)
    return () => clearTimeout(timer)
  }, [copied])

  return (
    <button
      type="button"
      aria-label={`Copy wallet address ${address}`}
      onClick={() => {
        navigator.clipboard.writeText(address).then(
          () => {
            setCopied(true)
            toast('Wallet address copied', 'success')
          },
          () => toast('Could not copy the address', 'error'),
        )
      }}
      className="cut-sm group flex w-full items-start gap-2 border border-white/10 bg-black/30 px-3 py-2.5 text-left transition hover:border-white/25"
    >
      <Wallet className="mt-0.5 h-3.5 w-3.5 shrink-0 text-white/55" />
      <span className="min-w-0 flex-1">
        <span className="block font-display text-[9px] tracking-[0.2em] text-white/55">WALLET</span>
        <span className="mt-0.5 block break-all font-data text-[11px] leading-relaxed text-white/70">
          {address}
        </span>
      </span>
      {copied ? (
        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-aqua-500" />
      ) : (
        <Copy className="mt-0.5 h-3.5 w-3.5 shrink-0 text-white/55 transition group-hover:text-white/60" />
      )}
    </button>
  )
}

export function AccountMenu({
  address,
  profile,
  walletAddress = null,
  onSwitchSession,
  onSignOut,
  onClose,
}: {
  address: string
  profile: Profile | null
  /**
   * Set only when the connected wallet is *not* the one this session belongs
   * to — switching accounts inside a wallet does that without touching us.
   */
  walletAddress?: string | null
  /** Sign in as the connected wallet instead, ending the disagreement. */
  onSwitchSession?: () => Promise<void>
  onSignOut: () => Promise<void>
  onClose: () => void
}) {
  const [signingOut, setSigningOut] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [switchError, setSwitchError] = useState('')
  const dialogRef = useRef<HTMLDivElement>(null)
  useFocusTrap(dialogRef)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <Portal>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="absolute inset-0 bg-black/75 backdrop-blur-sm"
        />

        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label="Your account"
          className="cut-lg relative w-full max-w-sm border border-white/12 bg-[#08080f] p-5 shadow-[0_0_60px_rgba(0,0,0,0.6)]"
        >
          <div className="mb-4 flex items-center gap-2">
            <h2 className="flex-1 font-display text-[11px] tracking-[0.2em] text-white/80">
              ACCOUNT
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="flex h-11 w-11 items-center justify-center text-white/55 transition hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {profile ? (
            <div className="mb-4 flex items-center gap-3">
              {/* Level and XP live on the sheet; this is identity, so the ring
                stays empty rather than fetching quests to fill it in. */}
              <Avatar seed={avatarSeed(profile)} level={0} pct={0} size="h-12 w-12" label={null} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-display text-[15px] leading-tight font-bold text-white">
                  {profile.displayName}
                </div>
                <div className="truncate font-data text-[10px] text-white/55">
                  {profileUrl(profile.handle)}
                </div>
              </div>
            </div>
          ) : (
            <p className="mb-4 font-data text-[11px] leading-relaxed text-white/55">
              This wallet doesn't own a giftro yet.
            </p>
          )}

          <CopyableAddress address={address} />

          {/* The session cookie is still the truth — the API checks it and
              nothing here has changed hands — so this reports a disagreement
              rather than acting on it. Signing is the only way to move a
              session to another wallet, and only the person can do that. */}
          {walletAddress && walletAddress !== address && (
            <div className="cut-sm mt-3 border border-banana-500/30 bg-banana-500/5 p-3">
              <p className="flex items-center gap-1.5 font-display text-[10px] tracking-[0.2em] text-banana-500">
                <AlertTriangle className="h-3 w-3 shrink-0" /> A DIFFERENT WALLET IS CONNECTED
              </p>
              <p className="mt-2 font-data text-[10px] leading-relaxed text-white/55">
                Your wallet is on{' '}
                <span className="break-all text-white/75">{walletAddress}</span>, but you are
                signed in as the address above. You stay signed in as it until you do something
                about it.
              </p>
              {switchError && (
                <p className="mt-2 font-data text-[10px] leading-relaxed text-pink-500">
                  {switchError}
                </p>
              )}
              {onSwitchSession && (
                <button
                  type="button"
                  disabled={switching || signingOut}
                  onClick={() => {
                    setSwitching(true)
                    setSwitchError('')
                    void onSwitchSession()
                      .catch((err: unknown) =>
                        setSwitchError(
                          err instanceof Error ? err.message : 'Could not sign in as that wallet.',
                        ),
                      )
                      .finally(() => setSwitching(false))
                  }}
                  className="mt-2.5 inline-flex items-center gap-1.5 font-display text-[10px] tracking-[0.2em] text-white/70 transition hover:text-white disabled:opacity-40"
                >
                  {switching ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Wallet className="h-3 w-3" />
                  )}
                  {switching ? 'CHECK YOUR WALLET' : 'SIGN IN AS IT INSTEAD'}
                </button>
              )}
            </div>
          )}

          <div className="mt-4 flex gap-2">
            {profile ? (
              <>
                <SecondaryButton href={`/${profile.handle}`} className="flex-1 !px-3">
                  <ArrowUpRight className="h-3.5 w-3.5" /> VIEW
                </SecondaryButton>
                <PrimaryButton href={`/${profile.handle}/edit`} className="flex-1 !px-3">
                  <Pencil className="h-3.5 w-3.5" /> EDIT GIFTRO
                </PrimaryButton>
              </>
            ) : (
              <PrimaryButton href="/new" className="flex-1">
                <Sparkles className="h-3.5 w-3.5" /> CLAIM A HANDLE
              </PrimaryButton>
            )}
          </div>

          {profile && (
            <a
              href="/settings"
              className="mt-3 inline-flex items-center font-data text-[10px] tracking-[0.14em] text-white/55 transition hover:text-white"
            >
              SETTINGS
            </a>
          )}

          {profile && <NotificationPreferences />}

          <button
            type="button"
            disabled={signingOut || switching}
            onClick={() => {
              setSigningOut(true)
              void onSignOut().finally(() => {
                setSigningOut(false)
                onClose()
              })
            }}
            className="mt-4 flex items-center gap-1.5 font-data text-[10px] tracking-[0.14em] text-white/55 transition hover:text-pink-500 disabled:opacity-40"
          >
            <LogOut className="h-3 w-3" />
            {signingOut ? 'LOGGING OUT…' : 'LOG OUT'}
          </button>
        </div>
      </div>
    </Portal>
  )
}
