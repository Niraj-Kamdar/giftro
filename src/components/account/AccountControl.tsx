// The top-right control, identical on every surface: CONNECT when nobody is
// signed in, your giftro when somebody is, and `AccountMenu` behind it.
//
// It runs in two modes so that being uniform does not cost a public sheet the
// whole wallet stack.
//
// Under a `WalletProvider` — /app, /new, /edit — it just reads the live
// session. On a bare page like a sheet it renders from the session cookie
// alone (`useSession`, one GET, no Privy, no adapter) and mounts the provider
// the moment somebody actually clicks. Nothing before that click needs a
// wallet: showing who you are is a cookie, and only connecting, signing and
// logging out need the real thing.
//
// `lazy()` and not a plain import, or the point would be lost: a static import
// puts Privy and the wallet adapter in the sheet's bundle whether or not
// anything renders them, and a sheet is the page whose whole job is opening
// fast for a stranger. This way they are a chunk that is fetched on the click.

import { lazy, Suspense, useContext, useEffect, useRef, useState } from 'react'
import { Loader2, Wallet } from '../icons'
import { SecondaryButton } from '../forms/controls'
import { useSession } from '../../hooks/useSession'
import { WalletSessionContext } from '../../hooks/useWalletSession'
import { AccountMenu } from './AccountMenu'
import type { Profile } from '../../lib/db/profile'

const WalletProvider = lazy(() =>
  import('../providers/WalletProvider').then((module) => ({ default: module.WalletProvider })),
)

/** What the pill says when signed in: the handle if there is one, else the wallet. */
function label(profile: Profile | null, address: string): string {
  if (profile) return profile.handle.toUpperCase()
  return `${address.slice(0, 4)}…${address.slice(-4)}`
}

/** Holds the control's width while the session check is in flight. */
function Placeholder() {
  return <span className="cut-sm h-[30px] w-[104px] shrink-0 bg-white/5" aria-hidden />
}

function ProfilePill({
  profile,
  address,
  onClick,
}: {
  profile: Profile | null
  address: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Your account"
      className="cut-sm slab flex shrink-0 items-center gap-2 px-2.5 py-1.5 font-display text-[10px] tracking-[0.18em] text-white/70 transition hover:text-white"
    >
      <span className="h-4 w-4 shrink-0 rounded-full bg-gradient-to-br from-aqua-500 via-sky-500 to-lavender-500" />
      <span className="max-w-[9rem] truncate">{label(profile, address)}</span>
    </button>
  )
}

function ConnectPill({ onClick }: { onClick: () => void }) {
  return (
    <SecondaryButton onClick={onClick} className="!shrink-0 !px-2.5 !py-1.5">
      <Wallet className="h-3.5 w-3.5" /> CONNECT
    </SecondaryButton>
  )
}

/**
 * The control with the wallet stack underneath it.
 *
 * `intent` is what the person clicked on the way in, on a page that had no
 * provider until they did — so the click is not swallowed by the mount.
 */
function LiveAccount({ intent }: { intent?: 'connect' | 'menu' }) {
  const wallet = useContext(WalletSessionContext)
  const { profile } = useSession()
  const [menuOpen, setMenuOpen] = useState(intent === 'menu')
  const [signing, setSigning] = useState(false)
  const [error, setError] = useState('')
  const started = useRef(false)

  useEffect(() => {
    if (intent !== 'connect' || started.current || !wallet) return
    started.current = true
    void wallet.connect()
  }, [intent, wallet])

  if (!wallet) return <Placeholder />
  const { ready, connected, signedIn, address, connect, signIn, signOut } = wallet

  // Signed in short-circuits `ready` on purpose: the cookie already answered,
  // and making a returning visitor watch CONNECT turn into their own handle is
  // the flicker this control exists to avoid.
  if (signedIn && address) {
    return (
      <>
        <ProfilePill profile={profile} address={address} onClick={() => setMenuOpen(true)} />
        {menuOpen && (
          <AccountMenu
            address={address}
            profile={profile}
            onSignOut={signOut}
            onClose={() => setMenuOpen(false)}
          />
        )}
      </>
    )
  }

  if (!ready) return <Placeholder />

  if (!connected) return <ConnectPill onClick={() => void connect()} />

  // Connected but unsigned — one signature short of an account. A failure here
  // is worth reading (an unanswered popup, a wallet that cannot sign), so it
  // hangs under the button rather than being swallowed.
  return (
    <span className="relative flex shrink-0 items-center">
      <SecondaryButton
        onClick={() => {
          setSigning(true)
          setError('')
          void signIn()
            .catch((err: unknown) =>
              setError(err instanceof Error ? err.message : 'Could not verify your wallet.'),
            )
            .finally(() => setSigning(false))
        }}
        disabled={signing}
        className="!px-2.5 !py-1.5"
      >
        {signing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
        {signing ? 'CHECK WALLET' : 'VERIFY WALLET'}
      </SecondaryButton>
      {error && (
        <span className="cut-sm absolute top-full right-0 mt-1.5 w-56 border border-pink-500/35 bg-[#12060c] px-2 py-1.5 font-data text-[10px] leading-relaxed text-pink-500">
          {error}
        </span>
      )}
    </span>
  )
}

/** The cookie-only control, until somebody clicks it. */
function StandaloneAccount() {
  const { checked, address, profile } = useSession()
  const [intent, setIntent] = useState<'connect' | 'menu' | null>(null)

  // Whatever was on screen when they clicked. Suspending back to a blank
  // placeholder would make the button they just pressed disappear for as long
  // as the wallet chunk takes to arrive.
  const current = address ? (
    <ProfilePill profile={profile} address={address} onClick={() => setIntent('menu')} />
  ) : (
    <ConnectPill onClick={() => setIntent('connect')} />
  )

  if (intent) {
    return (
      <Suspense fallback={current}>
        <WalletProvider>
          <LiveAccount intent={intent} />
        </WalletProvider>
      </Suspense>
    )
  }

  return checked ? current : <Placeholder />
}

export function AccountControl() {
  const wallet = useContext(WalletSessionContext)
  return wallet ? <LiveAccount /> : <StandaloneAccount />
}
