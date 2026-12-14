// The wallet picker. Ours, not Privy's.
//
// Two panes, because there are exactly two kinds of person arriving here:
// somebody who already has a Solana wallet, and somebody who does not. The
// first list comes from the official wallet adapter, which discovers whatever
// the browser actually registered through the Wallet Standard — Phantom,
// Solflare, Backpack — with no per-wallet integration on our side. The second
// is Privy, kept for the one thing the adapter cannot do: hand somebody
// without a wallet a wallet, off an email code.
//
// Selecting a wallet is the whole interaction: `select()` writes the choice
// and the provider's autoConnect effect does the connecting. Calling
// `connect()` here as well is the classic double-connect race — the adapter
// has not re-rendered yet, so it throws WalletNotSelectedError.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { WalletReadyState } from '@solana/wallet-adapter-base'
import { useWallet } from '@solana/wallet-adapter-react'
import { useLoginWithEmail, usePrivy } from '@privy-io/react-auth'
import { useCreateWallet } from '@privy-io/react-auth/solana'
import { Loader2, Mail, Wallet, X } from '../icons'
import { Portal } from '../Portal'
import { PrimaryButton } from '../forms/controls'
import { EmptyState } from '../ui/EmptyState'
import { FancyQR } from '../sheet/ui'
import { walletHandoff, type WalletHandoff } from '../../lib/wallet/deepLink'
import { useIsMobile } from '../../hooks/useIsMobile'
import { useFocusTrap } from '../../hooks/useFocusTrap'

const OTP_LENGTH = 6

function Row({
  onClick,
  disabled,
  children,
}: {
  onClick: () => void
  disabled?: boolean
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="cut-sm flex w-full items-center gap-3 border border-white/10 bg-black/30 px-3 py-2.5 text-left font-display text-[11px] tracking-[0.14em] text-white/75 transition enabled:hover:border-white/25 enabled:hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  )
}

/** The installed-wallet list. */
function WalletPane({
  onEmail,
  error,
  clearError,
  mobile,
}: {
  onEmail: () => void
  error: string
  clearError: () => void
  mobile: boolean
}) {
  const { wallets, select, connecting, wallet } = useWallet()

  // `Installed` is a wallet the browser really has. `Loadable` covers the
  // mobile adapter, which is not installed anywhere but can still be reached.
  const available = useMemo(
    () =>
      wallets.filter(
        (entry) =>
          entry.readyState === WalletReadyState.Installed ||
          entry.readyState === WalletReadyState.Loadable,
      ),
    [wallets],
  )

  // Wallets the adapter knows about but this browser does not have. Each one
  // links to its own install page (the adapter carries the URL), so the dead
  // end is a set of real doors rather than one paragraph naming Phantom.
  const missing = useMemo(
    () => wallets.filter((entry) => entry.readyState === WalletReadyState.NotDetected),
    [wallets],
  )

  return (
    <>
      {available.length > 0 ? (
        <div className="space-y-1.5">
          {available.map(({ adapter }) => {
            const busy = connecting && wallet?.adapter.name === adapter.name
            return (
              <Row
                key={adapter.name}
                disabled={connecting}
                onClick={() => {
                  clearError()
                  select(adapter.name)
                }}
              >
                <img src={adapter.icon} alt="" className="h-5 w-5 shrink-0" />
                <span className="flex-1">{adapter.name.toUpperCase()}</span>
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-white/55" />}
              </Row>
            )
          })}
        </div>
      ) : (
        <>
          <EmptyState icon={Wallet} title="NO SOLANA WALLET DETECTED" className="!py-5">
            Install one below, open this page inside a wallet app on your phone, or
            make a wallet with an email instead.
          </EmptyState>
          {missing.length > 0 && (
            <div className="flex flex-wrap justify-center gap-1.5">
              {missing
                .filter(({ adapter }) => adapter.url)
                .map(({ adapter }) => (
                  <a
                    key={adapter.name}
                    href={adapter.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="cut-sm inline-flex min-h-9 items-center border border-white/10 bg-black/30 px-2 font-display text-[9px] tracking-[0.14em] text-white/60 transition hover:border-white/25 hover:text-white"
                  >
                    GET {adapter.name.toUpperCase()}
                  </a>
                ))}
            </div>
          )}
        </>
      )}

      {(mobile || available.length === 0) && (
        <PhoneHandoff
          mobile={mobile}
          wallets={available
            .map(({ adapter }) => ({ name: adapter.name, url: adapter.url }))
            .filter((wallet) => wallet.url)}
        />
      )}

      {error && <p className="mt-3 font-data text-[10px] text-pink-500">{error}</p>}

      <div className="my-4 flex items-center gap-3">
        <span className="h-px flex-1 bg-white/10" />
        <span className="font-data text-[10px] tracking-[0.2em] text-white/55">OR</span>
        <span className="h-px flex-1 bg-white/10" />
      </div>

      <Row onClick={onEmail} disabled={connecting}>
        <Mail className="h-4 w-4 shrink-0 text-white/55" />
        <span className="flex-1">CONTINUE WITH EMAIL</span>
      </Row>

      <p className="mt-3 font-data text-[10px] leading-relaxed text-white/55">
        No wallet? Email gets you one — you never see a seed phrase.
      </p>
    </>
  )
}

/**
 * The phone path: a code to open this page on another device, and a deep link
 * into each wallet's in-app browser. Shown on a phone always, and on a desktop
 * only when no wallet was detected -- which is exactly the dead end the old
 * "install Phantom" paragraph left somebody in.
 *
 * The code is rendered only after mount (`page` starts empty), because it
 * encodes `window.location` and this component can be server-rendered.
 */
function PhoneHandoff({ mobile, wallets }: { mobile: boolean; wallets: WalletHandoff[] }) {
  // Read during render, not in an effect: the modal only exists after a click,
  // so there is no server render to disagree with. `typeof window` keeps it
  // harmless if that ever stops being true.
  const page = typeof window === 'undefined' ? '' : window.location.href
  if (!page) return null

  const origin = new URL(page).origin
  const links = wallets.map((wallet) => walletHandoff(wallet, page, origin))

  return (
    <div className="mt-4 border-t border-white/8 pt-3">
      <div className="flex items-center gap-2">
        <span className="font-display text-[9px] tracking-[0.2em] text-white/55">ON YOUR PHONE</span>
        <span className="h-px flex-1 bg-white/10" />
      </div>

      <div className="mt-2 flex items-start gap-3">
        <div className="cut well shrink-0 p-1.5">
          <FancyQR text={page} className="h-20 w-20" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-data text-[10px] leading-relaxed text-white/55">
            {mobile
              ? 'Open this page in a wallet app, or scan the code from another device.'
              : 'Scan this with your phone to open the page there, where a wallet can connect.'}
          </p>
          {links.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {links.map((link) => (
                <a
                  key={link.name}
                  href={link.href}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="cut-sm inline-flex min-h-8 items-center border border-white/10 bg-black/30 px-2 py-1 font-display text-[9px] tracking-[0.14em] text-white/70 transition hover:border-white/25 hover:text-white"
                >
                  {link.browse ? `OPEN IN ${link.name.toUpperCase()}` : `GET ${link.name.toUpperCase()}`}
                </a>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * Email OTP, ending in an embedded wallet.
 *
 * The wallet has to be created by hand here. Privy's `createOnLogin` only
 * fires for logins through its own modal — a whitelabel `loginWithCode` leaves
 * the user with no wallet at all, which would strand them one step from the
 * finish line with nothing to sign with.
 */
function EmailPane({ onBack, ready }: { onBack: () => void; ready: boolean }) {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [provisioning, setProvisioning] = useState(false)
  const { createWallet } = useCreateWallet()

  const { sendCode, loginWithCode, state } = useLoginWithEmail({
    onComplete: ({ user, isNewUser }) => {
      // A returning user already has one; asking again throws.
      if (!isNewUser && user.linkedAccounts.some((a) => a.type === 'wallet')) return
      setProvisioning(true)
      void createWallet()
        .catch(() => setError('Signed in, but making your wallet failed. Try again.'))
        .finally(() => setProvisioning(false))
    },
    onError: () => setError('That did not work. Check the code and try again.'),
  })

  const sending = state.status === 'sending-code'
  const submitting = state.status === 'submitting-code' || provisioning
  const sent = state.status === 'awaiting-code-input' || state.status === 'submitting-code'

  const send = useCallback(async () => {
    setError('')
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      setError('That does not look like an email address.')
      return
    }
    try {
      await sendCode({ email })
    } catch {
      setError('Could not send the code. Try again.')
    }
  }, [email, sendCode])

  const submit = useCallback(async () => {
    setError('')
    try {
      await loginWithCode({ code })
    } catch {
      // `onError` already sets the message.
    }
  }, [code, loginWithCode])

  return (
    <>
      {!sent ? (
        <div className="space-y-3">
          <input
            type="email"
            autoFocus
            value={email}
            placeholder="you@somewhere.com"
            aria-label="Email address"
            onChange={(event) => setEmail(event.target.value.trim())}
            onKeyDown={(event) => event.key === 'Enter' && void send()}
            className="cut-sm w-full border border-white/12 bg-black/40 px-3 py-2 font-data text-[13px] text-white placeholder-white/55 transition focus:border-lavender-500 focus:shadow-[0_0_0_1px_var(--color-lavender-500)]"
          />
          {/* Privy is no longer waited on before the header renders, so this
              pane is the one place that can still be ahead of it. */}
          <PrimaryButton
            onClick={() => void send()}
            disabled={sending || !ready}
            className="w-full"
          >
            {sending || !ready ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {!ready ? 'ONE SEC…' : sending ? 'SENDING…' : 'SEND CODE'}
          </PrimaryButton>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="font-data text-[11px] text-white/55">
            Code sent to <span className="text-white/75">{email}</span>.
          </p>
          <input
            type="text"
            autoFocus
            inputMode="numeric"
            maxLength={OTP_LENGTH}
            value={code}
            placeholder="000000"
            aria-label="Six-digit code"
            onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
            onKeyDown={(event) => event.key === 'Enter' && void submit()}
            className="cut-sm w-full border border-white/12 bg-black/40 px-3 py-2 text-center font-data text-[18px] tracking-[0.4em] text-white placeholder-white/55 transition focus:border-lavender-500 focus:shadow-[0_0_0_1px_var(--color-lavender-500)]"
          />
          <PrimaryButton
            onClick={() => void submit()}
            disabled={submitting || code.length < OTP_LENGTH}
            className="w-full"
          >
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {provisioning ? 'MAKING YOUR WALLET…' : submitting ? 'CHECKING…' : 'CONTINUE'}
          </PrimaryButton>
        </div>
      )}

      {error && <p className="mt-3 font-data text-[10px] text-pink-500">{error}</p>}

      <button
        type="button"
        onClick={onBack}
        className="mt-4 font-data text-[10px] tracking-[0.14em] text-white/55 transition hover:text-white/70"
      >
        ← back to wallets
      </button>
    </>
  )
}

export function ConnectModal({
  onClose,
  error,
  clearError,
}: {
  onClose: () => void
  error: string
  clearError: () => void
}) {
  const [pane, setPane] = useState<'wallets' | 'email'>('wallets')
  const { ready } = usePrivy()
  const { disconnect } = useWallet()
  const dialogRef = useRef<HTMLDivElement>(null)
  useFocusTrap(dialogRef)

  // A phone has no extensions, so the modal has to offer the browser-based
  // path. The hook reads matchMedia through useSyncExternalStore, so the
  // server render and the first client render agree.
  const mobile = useIsMobile()

  // Choosing email means choosing the embedded wallet, so the external one has
  // to go. `WalletSessionProvider` resolves an external address ahead of the
  // embedded one — correct when the person just picked a wallet, wrong here:
  // an installed wallet that autoConnected in the background would otherwise
  // shadow the wallet this pane is about to make, and the SIWS signature would
  // be Phantom's. Both routes then land on the same giftro, which is exactly
  // the symptom. `disconnect()` also clears the wallet the adapter remembers,
  // so autoConnect does not bring it back on the next page.
  const openEmail = useCallback(() => {
    clearError()
    void disconnect().catch(() => {})
    setPane('email')
  }, [clearError, disconnect])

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
          aria-label="Connect a wallet"
          className="cut-lg relative w-full max-w-sm border border-white/12 bg-[#08080f] p-5 shadow-[0_0_60px_rgba(0,0,0,0.6)]"
        >
          <div className="mb-4 flex items-center gap-2">
            <Wallet className="h-4 w-4 text-aqua-500" />
            <h2 className="flex-1 font-display text-[11px] tracking-[0.2em] text-white/80">
              {pane === 'wallets' ? 'CONNECT' : 'CONTINUE WITH EMAIL'}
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

          {pane === 'wallets' ? (
            <WalletPane
              error={error}
              clearError={clearError}
              onEmail={openEmail}
              mobile={mobile}
            />
          ) : (
            <EmailPane ready={ready} onBack={() => setPane('wallets')} />
          )}
        </div>
      </div>
    </Portal>
  )
}
