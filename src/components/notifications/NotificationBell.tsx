// The bell in the app header: unread count, and the inbox behind a click.
//
// Wallet-free by design. It reads the session cookie (`useSession`) and fetches
// its own count -- no `WalletProvider`, no Privy, no adapter -- so putting it in
// the header costs the entry chunk one button and one small GET, not the wallet
// stack. The inbox it opens is plain fetch too; only `AccountControl` ever
// mounts a wallet, and only on a click.

import { useEffect, useState } from 'react'
import { Bell } from '../icons'
import { useSession } from '../../hooks/useSession'
import { api } from '../../lib/api/client'
import { unreadLabel } from '../../lib/notification/format'
import { Skeleton } from '../ui/Skeleton'
import { NotificationInbox, type InboxPage } from './NotificationInbox'

export function NotificationBell() {
  const { checked, profile } = useSession()
  const profileId = profile?.id ?? null

  const [unread, setUnread] = useState(0)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!profileId) return

    let cancelled = false
    // limit=1: the count and the total come back with any page, so there is no
    // reason to pull a whole inbox into the header.
    void api.get<InboxPage>('/api/notifications?limit=1').then((result) => {
      if (!cancelled && result.ok) setUnread(result.value.unread)
    })

    return () => {
      cancelled = true
    }
  }, [profileId])

  // Same box as the bell: the header should not reflow when the cookie answers.
  if (!checked) return <Skeleton className="h-11 w-11" />
  if (!profile) return null

  const label = unreadLabel(unread)

  return (
    <>
      <button
        type="button"
        aria-label={label ? `Notifications, ${unread} unread` : 'Notifications'}
        onClick={() => setOpen(true)}
        className="cut-sm slab relative flex h-11 w-11 shrink-0 items-center justify-center text-white/60 transition hover:text-white"
      >
        <Bell className="h-4 w-4" />
        {label && (
          <span
            aria-hidden
            className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center bg-pink-500 px-1 font-display text-[9px] leading-none font-bold text-black"
          >
            {label}
          </span>
        )}
      </button>

      {open && (
        <NotificationInbox onClose={() => setOpen(false)} onUnreadChange={setUnread} />
      )}
    </>
  )
}
