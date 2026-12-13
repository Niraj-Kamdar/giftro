// The app surface's own header — same chrome as the editor's and the sheet's,
// minus their labels.
//
// The wallet lives here rather than in the page body because that is where a
// wallet button lives in every other app, and because /app's body is search:
// nothing there needs a wallet, so nothing there should be interrupted by one.
// It is `AccountControl`, the same component the sheet and the editor use, so
// the top-right corner means the same thing everywhere.

import { Wordmark } from '../Wordmark'
import { AccountControl } from '../account/AccountControl'
import { NotificationBell } from '../notifications/NotificationBell'

export function AppHeader() {
  return (
    <header className="sticky top-0 z-30 border-b border-white/8 bg-[#05050b]/80 backdrop-blur-md">
      <div className="mx-auto flex max-w-3xl items-center gap-2 px-3 py-2 sm:px-4">
        <a href="/" className="flex min-h-11 items-center">
          <Wordmark />
        </a>
        <span className="flex-1" />
        <NotificationBell />
        <AccountControl />
      </div>
    </header>
  )
}
