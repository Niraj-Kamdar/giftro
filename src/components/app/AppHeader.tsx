// The app surface's own header — same chrome as the editor's, minus the
// EDITING label, plus the address chip the editor has no room for. Shown in
// every state so leaving is always one click, but the chip itself only
// appears once there is a session to disconnect.

import { Wordmark } from '../Wordmark'
import { SecondaryButton } from '../forms/controls'

function short(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`
}

export function AppHeader({
  address,
  onSignOut,
}: {
  address: string | null
  onSignOut: () => void
}) {
  return (
    <header className="sticky top-0 z-30 border-b border-white/8 bg-[#05050b]/80 backdrop-blur-md">
      <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
        <a href="/">
          <Wordmark />
        </a>
        <span className="flex-1" />
        {address && (
          <>
            <span className="cut-sm border border-white/10 bg-black/30 px-2.5 py-1.5 font-data text-[11px] text-white/60">
              {short(address)}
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
