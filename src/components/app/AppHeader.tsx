// The app surface's own header — same chrome as the editor's, minus the
// EDITING label, plus the wallet control.
//
// The wallet lives here rather than in the page body because that is where a
// wallet button lives in every other app, and because /app's body is search:
// nothing there needs a wallet, so nothing there should be interrupted by one.

import { Wordmark } from '../Wordmark'
import { SecondaryButton } from '../forms/controls'
import { Wallet } from '../icons'

function short(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`
}

export function AppHeader({
  ready,
  connected,
  signedIn,
  address,
  onConnect,
  onSignIn,
  onSignOut,
}: {
  ready: boolean
  connected: boolean
  signedIn: boolean
  address: string | null
  onConnect: () => void
  onSignIn: () => Promise<void>
  onSignOut: () => void
}) {
  return (
    <header className="sticky top-0 z-30 border-b border-white/8 bg-[#05050b]/80 backdrop-blur-md">
      <div className="mx-auto flex max-w-3xl items-center gap-2 px-4 py-3">
        <a href="/">
          <Wordmark />
        </a>
        <span className="flex-1" />

        {!ready ? null : !connected ? (
          <SecondaryButton onClick={onConnect} className="!px-2.5 !py-1.5">
            <Wallet className="h-3.5 w-3.5" /> CONNECT
          </SecondaryButton>
        ) : !signedIn ? (
          <SecondaryButton onClick={() => void onSignIn()} className="!px-2.5 !py-1.5">
            VERIFY WALLET
          </SecondaryButton>
        ) : (
          <>
            <span className="cut-sm border border-white/10 bg-black/30 px-2.5 py-1.5 font-data text-[11px] text-white/60">
              {address && short(address)}
            </span>
            <SecondaryButton onClick={onSignOut} className="!px-2.5 !py-1.5">
              DISCONNECT
            </SecondaryButton>
          </>
        )}
      </div>
    </header>
  )
}
