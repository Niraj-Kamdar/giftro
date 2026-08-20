// What the profile button opens: the wallet you are signed in as, the giftro
// it owns, and the way out.
//
// A modal rather than a dropdown because the same control sits in three
// different headers at three different widths, and a centred dialog is the one
// shape that does not have to know which.

import { useEffect, useState } from 'react'
import { ArrowUpRight, Check, Copy, LogOut, Pencil, Sparkles, Wallet, X } from '../icons'
import { Avatar } from '../sheet/shared'
import { Portal } from '../Portal'
import { PrimaryButton, SecondaryButton } from '../forms/controls'
import { avatarSeed } from '../../lib/sheet/view'
import type { Profile } from '../../lib/db/profile'

function CopyableAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1600)
    return () => clearTimeout(timer)
  }, [copied])

  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(address).then(() => setCopied(true))
      }}
      className="cut-sm group flex w-full items-start gap-2 border border-white/10 bg-black/30 px-3 py-2.5 text-left transition hover:border-white/25"
    >
      <Wallet className="mt-0.5 h-3.5 w-3.5 shrink-0 text-white/35" />
      <span className="min-w-0 flex-1">
        <span className="block font-display text-[9px] tracking-[0.2em] text-white/35">WALLET</span>
        <span className="mt-0.5 block break-all font-data text-[11px] leading-relaxed text-white/70">
          {address}
        </span>
      </span>
      {copied ? (
        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-aqua-500" />
      ) : (
        <Copy className="mt-0.5 h-3.5 w-3.5 shrink-0 text-white/30 transition group-hover:text-white/60" />
      )}
    </button>
  )
}

export function AccountMenu({
  address,
  profile,
  onSignOut,
  onClose,
}: {
  address: string
  profile: Profile | null
  onSignOut: () => Promise<void>
  onClose: () => void
}) {
  const [signingOut, setSigningOut] = useState(false)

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
              className="text-white/35 transition hover:text-white"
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
                <div className="truncate font-data text-[10px] text-white/40">
                  giftro.fun/{profile.handle}
                </div>
              </div>
            </div>
          ) : (
            <p className="mb-4 font-data text-[11px] leading-relaxed text-white/40">
              This wallet doesn't own a giftro yet.
            </p>
          )}

          <CopyableAddress address={address} />

          <div className="mt-4 flex gap-2">
            {profile ? (
              <>
                <a href={`/${profile.handle}`} className="flex-1">
                  <SecondaryButton className="w-full !px-3">
                    <ArrowUpRight className="h-3.5 w-3.5" /> VIEW
                  </SecondaryButton>
                </a>
                <a href={`/${profile.handle}/edit`} className="flex-1">
                  <PrimaryButton className="w-full !px-3">
                    <Pencil className="h-3.5 w-3.5" /> EDIT GIFTRO
                  </PrimaryButton>
                </a>
              </>
            ) : (
              <a href="/new" className="flex-1">
                <PrimaryButton className="w-full">
                  <Sparkles className="h-3.5 w-3.5" /> CLAIM A HANDLE
                </PrimaryButton>
              </a>
            )}
          </div>

          <button
            type="button"
            disabled={signingOut}
            onClick={() => {
              setSigningOut(true)
              void onSignOut().finally(() => {
                setSigningOut(false)
                onClose()
              })
            }}
            className="mt-4 flex items-center gap-1.5 font-data text-[10px] tracking-[0.14em] text-white/35 transition hover:text-pink-500 disabled:opacity-40"
          >
            <LogOut className="h-3 w-3" />
            {signingOut ? 'LOGGING OUT…' : 'LOG OUT'}
          </button>
        </div>
      </div>
    </Portal>
  )
}
