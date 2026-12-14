// The app surface at /app: search, then whatever this wallet owns.
//
// Search comes first and is never gated — reading Giftro is public, and a
// wallet is only ever needed to *make* something. So the box is the page: it
// sits in the middle, it is the largest thing on it, and it renders before the
// wallet is even ready.
//
// The wallet moved to the header, where every other app puts it. What is left
// down here is one quiet line about what this wallet owns — or, once there is
// something to show, the card for it.
//
// Nothing here mounts `WalletProvider`, deliberately — the same arrangement a
// public sheet uses. This page reads the session **cookie** (`useSession`, one
// GET, no Privy, no adapter), and `AccountControl` in the header mounts the
// wallet stack behind `lazy()` the moment somebody actually clicks CONNECT.
// Wrapping the shell in the provider instead put ~134 kB of Privy in front of
// the first paint of a page whose own copy reads "no wallet needed to look",
// and `client:only` means nothing at all is on screen until that lands.
//
// `refreshSession()` runs on sign-in and `clearSession()` on sign-out (see
// `WalletSessionProvider`), and both publish to the store `useSession` reads,
// so this stays live once the header does mount the real thing.

import { useSession } from '../../hooks/useSession'
import type { Profile } from '../../lib/db/profile'
import { Dices } from '../icons'
import { AppHeader } from './AppHeader'
import { MyProfileCard } from './MyProfileCard'
import { OwnedAssets } from './OwnedAssets'
import { SearchBox } from '../search/SearchBox'
import { SavedSearches } from '../search/SavedSearches'
import { CommandPalette } from '../palette/CommandPalette'
import { ErrorBoundary } from '../ui/ErrorBoundary'
import { Skeleton } from '../ui/Skeleton'
import { ToastProvider } from '../feedback/Toast'

/** A quiet line under the search box. Never a box — the box is the search box. */
function Aside({ children }: { children: React.ReactNode }) {
  return <p className="text-center font-data text-[11px] text-white/55">{children}</p>
}

function Link({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} className="inline-flex min-h-11 items-center text-aqua-500 transition hover:text-aqua-500/70">
      {children}
    </a>
  )
}

export function AppShell() {
  // The boundary is inside the island because that is where a render error is
  // caught; without it a thrown child blanks the whole page with no way back.
  return (
    <ErrorBoundary label="app">
      <ToastProvider>
        <AppShellContent />
      </ToastProvider>
    </ErrorBoundary>
  )
}

function AppShellContent() {
  // The same answer the header is already reading — `/api/auth/session` returns
  // the owned profile alongside the address, so there is nothing extra to ask.
  const { checked, address, profile } = useSession()

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#04040a] text-white">
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="deco-grid absolute inset-0" />
        <div className="deco-scan absolute inset-0 opacity-40" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_35%,rgba(0,245,212,0.10),transparent_60%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_25%,#04040a_92%)]" />
      </div>

      <AppHeader />

      <CommandPalette />

      <main className="relative z-10 mx-auto flex min-h-[calc(100dvh-57px)] max-w-2xl flex-col justify-center px-4 py-12 md:px-6">
        <div className="text-center">
          <span className="cut-sm inline-flex items-center gap-1.5 border border-aqua-500/35 bg-aqua-500/8 px-2.5 py-1 font-display text-[9px] tracking-[0.2em] text-aqua-500">
            GIFTRO.FUN · THE SOLANA DIRECTORY
          </span>
          <h1 className="mt-5 font-display text-3xl font-bold tracking-tight md:text-5xl">
            Who are you <span className="text-lavender-500">looking for</span>?
          </h1>
        </div>

        <div className="mt-8">
          <SearchBox autoFocus size="xl" placeholder="a name, a role, or the handle you want" />
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 font-data text-[11px] text-white/55">
          <span>no wallet needed to look</span>
          <span className="hidden items-center gap-1 sm:inline-flex">
            <kbd className="cut-sm border border-white/10 px-1 py-0.5 font-data text-[9px] text-white/45">
              ⌘K
            </kbd>
            jumps anywhere
          </span>
          <a
            href="/random"
            className="inline-flex min-h-11 items-center gap-1.5 text-white/55 transition hover:text-lavender-500"
          >
            <Dices className="h-3.5 w-3.5" /> surprise me
          </a>
          <a
            href="/discover"
            className="inline-flex min-h-11 items-center gap-1.5 text-white/55 transition hover:text-aqua-500"
          >
            trending &amp; skills →
          </a>
        </div>

        <SavedSearches />

        <div className="mt-12">
          <Mine checked={checked} address={address} profile={profile} />
        </div>

        {address && (
          <div className="mt-6">
            {/* Keyed by wallet: a different sign-in starts from the loading
                state rather than showing the previous wallet's holdings. */}
            <OwnedAssets key={address} address={address} />
          </div>
        )}
      </main>
    </div>
  )
}

/**
 * What this wallet owns — one line, until there is a real thing to show.
 *
 * Driven by the session cookie, so the states are the three the cookie can
 * actually answer for. The wallet-adapter's in-between state — connected but
 * not yet signed — is not one of them: reading it would mean mounting the
 * provider here, which is the cost this page exists without. The header is
 * already showing VERIFY WALLET at that moment, which is the next step anyway.
 */
function Mine({
  checked,
  address,
  profile,
}: {
  checked: boolean
  address: string | null
  profile: Profile | null
}) {
  // Not "signed out" — the first check has not come back yet. A skeleton holds
  // the place the card (or the line) is about to take, so the page does not
  // jump when the cookie answers.
  if (!checked) {
    return (
      <div className="mx-auto max-w-md" aria-busy="true">
        <Skeleton className="h-24 w-full" label="Checking your wallet" />
      </div>
    )
  }

  if (!address) {
    return (
      <Aside>
        got one already? connect your wallet up there — or <Link href="/new">claim a handle</Link>
      </Aside>
    )
  }

  if (!profile) {
    return (
      <Aside>
        this wallet doesn't own a giftro yet — <Link href="/new">make one</Link>
      </Aside>
    )
  }

  return <MyProfileCard profile={profile} />
}
