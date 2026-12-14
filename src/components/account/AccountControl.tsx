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
import { AlertTriangle, Loader2, LogOut, Wallet } from '../icons'
import { SecondaryButton } from '../forms/controls'
import { Skeleton } from '../ui/Skeleton'
import { useSession } from '../../hooks/useSession'
import { shortAddress, WalletSessionContext } from '../../hooks/useWalletSession'
import { AccountMenu } from './AccountMenu'
import type { Profile } from '../../lib/db/profile'

const WalletProvider = lazy(() =>
  import('../providers/WalletProvider').then((module) => ({ default: module.WalletProvider })),
)

/** What the pill says when signed in: the handle if there is one, else the wallet. */
function label(profile: Profile | null, address: string): string {
  if (profile) return profile.handle.toUpperCase()
  return shortAddress(address)
}

/** Holds the control's width while the session check is in flight. */
function Placeholder() {
  return <Skeleton className="cut-sm h-11 w-[104px] shrink-0" />
}

function ProfilePill({
  profile,
  address,
  warn = false,
  onClick,
}: {
  profile: Profile | null
  address: string
  /** The connected wallet drifted away from this session — see `AccountMenu`. */
  warn?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={warn ? 'Your account — connected wallet changed' : 'Your account'}
      className="cut-sm slab flex shrink-0 items-center gap-2 px-2.5 py-1.5 font-display text-[10px] tracking-[0.18em] text-white/70 transition hover:text-white"
    >
      {warn ? (
        <AlertTriangle className="h-4 w-4 shrink-0 text-banana-500" />
      ) : (
        <span className="h-4 w-4 shrink-0 rounded-full bg-gradient-to-br from-aqua-500 via-sky-500 to-lavender-500" />
      )}
      <span className="max-w-[9rem] truncate">{label(profile, address)}</span>
    </button>
  )
}

function ConnectPill({ onClick, label = 'CONNECT' }: { onClick: () => void; label?: string }) {
  return (
    <SecondaryButton onClick={onClick} className="!shrink-0 !px-2.5 !py-1.5">
      <Wallet className="h-3.5 w-3.5" /> {label}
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
  const { profile, expired } = useSession()
  const [menuOpen, setMenuOpen] = useState(intent === 'menu')
  const [error, setError] = useState('')
  const [switching, setSwitching] = useState(false)
  const started = useRef(false)

  useEffect(() => {
    if (intent !== 'connect' || started.current || !wallet) return
    started.current = true
    void wallet.connect()
  }, [intent, wallet])

  if (!wallet) return <Placeholder />
  const {
    ready,
    connected,
    signedIn,
    signingIn,
    address,
    walletAddress,
    mismatched,
    connect,
    signIn,
    signOut,
    switchWallet,
  } = wallet

  // Signed in short-circuits `ready` on purpose: the cookie already answered,
  // and making a returning visitor watch CONNECT turn into their own handle is
  // the flicker this control exists to avoid.
  if (signedIn && address) {
    return (
      <>
        <ProfilePill
          profile={profile}
          address={address}
          warn={mismatched}
          onClick={() => setMenuOpen(true)}
        />
        {menuOpen && (
          <AccountMenu
            address={address}
            profile={profile}
            // Only when they disagree: naming the connected wallet on every
            // visit would be an extra address to read past for a state that is
            // almost always the same one twice.
            walletAddress={mismatched ? walletAddress : null}
            onSwitchSession={signIn}
            onSignOut={signOut}
            onClose={() => setMenuOpen(false)}
          />
        )}
      </>
    )
  }

  if (!ready) return <Placeholder />

  if (!connected) {
    // `expired` is the one state where CONNECT would be a lie: the wallet may
    // still be there, it is the session that ended. Say reconnect instead.
    return <ConnectPill onClick={() => void connect()} label={expired ? 'RECONNECT' : 'CONNECT'} />
  }

  // Connected but unsigned — one signature short of an account. A failure here
  // is worth reading (an unanswered popup, a wallet that cannot sign), so it
  // hangs under the button rather than being swallowed.
  //
  // The button is not always what gets it there: an embedded wallet signs
  // itself in, so this is a spinner for as long as that takes, and only
  // becomes something to press if it did not work.
  // The wallet the button is about to ask to sign, so that "different wallet"
  // next to it is a decision somebody can actually make rather than a guess.
  const title = walletAddress ? `Connected: ${shortAddress(walletAddress)}` : undefined

  return (
    <span className="relative flex shrink-0 items-center gap-1">
      <SecondaryButton
        onClick={() => {
          setError('')
          void signIn().catch((err: unknown) =>
            setError(err instanceof Error ? err.message : 'Could not verify your wallet.'),
          )
        }}
        disabled={signingIn || switching}
        className="!px-2.5 !py-1.5"
      >
        {signingIn ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
        {signingIn ? 'SIGNING IN' : 'VERIFY WALLET'}
      </SecondaryButton>

      {/* The way out of the wrong wallet. `AccountMenu` — which is where LOG
          OUT lives — hangs off the signed-in pill, so without this the only
          state you cannot leave from is the one you are most likely to be
          stuck in. */}
      <button
        type="button"
        title={title}
        aria-label={
          walletAddress
            ? `Use a different wallet — ${shortAddress(walletAddress)} is connected`
            : 'Use a different wallet'
        }
        disabled={signingIn || switching}
        onClick={() => {
          setError('')
          setSwitching(true)
          void switchWallet()
            .catch((err: unknown) =>
              setError(err instanceof Error ? err.message : 'Could not disconnect that wallet.'),
            )
            .finally(() => setSwitching(false))
        }}
        className="cut-sm slab flex h-11 w-11 shrink-0 items-center justify-center text-white/55 transition enabled:hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
      >
        {switching ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <LogOut className="h-3.5 w-3.5" />
        )}
      </button>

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
  const { checked, address, profile, expired } = useSession()
  const [intent, setIntent] = useState<'connect' | 'menu' | null>(null)

  // Whatever was on screen when they clicked. Suspending back to a blank
  // placeholder would make the button they just pressed disappear for as long
  // as the wallet chunk takes to arrive.
  const current = address ? (
    <ProfilePill profile={profile} address={address} onClick={() => setIntent('menu')} />
  ) : (
    <ConnectPill onClick={() => setIntent('connect')} label={expired ? 'RECONNECT' : 'CONNECT'} />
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
