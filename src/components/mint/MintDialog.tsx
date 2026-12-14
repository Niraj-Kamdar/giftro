/**
 * The donation picker, and the mint behind it.
 *
 * The tone here is the product decision, not a detail: this is a
 * buy-me-a-coffee, run the way a healthy open-source project runs one. So the
 * copy says out loud that the sheet is free, that the donation is optional, and
 * that skipping it is a normal thing to do — and "mint without donating" is a
 * plain visible control, not a greyed-out link hidden under the primary button.
 *
 * The one cost we cannot waive is network rent (~0.003 SOL), which goes to
 * Solana rather than to us. Saying so is the difference between "free" being
 * true and "free" being a surprise at the wallet prompt.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ExternalLink, Heart, Loader2, Sparkles, Wallet, X } from '../icons'
import { Portal } from '../Portal'
import { PrimaryButton, SecondaryButton } from '../forms/controls'
import { useToast } from '../feedback/toast-context'
import { useFocusTrap } from '../../hooks/useFocusTrap'
import { shortAddress } from '../../hooks/useWalletSession'
import type { Profile } from '../../lib/db/profile'
import {
  DEFAULT_DONATION_CENTS,
  NO_DONATION_CENTS,
  formatUsd,
  parseCustomDonation,
} from '../../lib/mint/donation'
import { formatSol } from '../../lib/mint/price'
import { useMint, type MintTarget } from './useMint'

/**
 * Rent for the asset account, in lamports. Quoted from the Core docs rather
 * than measured live: it is a fixed account size, the figure only moves if
 * Solana's rent parameters change, and an RPC round-trip to restate a constant
 * would delay the dialog for nothing. Shown as "about", because of that.
 */
const ASSET_RENT_LAMPORTS = 2_900_000

const CUSTOM = 'custom'

export function MintDialog({
  target,
  onClose,
  onMinted,
}: {
  target: MintTarget
  onClose: () => void
  onMinted: (profile: Profile) => void
}) {
  const mint = useMint(target)
  const [selection, setSelection] = useState<number | typeof CUSTOM>(DEFAULT_DONATION_CENTS)
  const [custom, setCustom] = useState('')
  const dialogRef = useRef<HTMLDivElement>(null)
  const toast = useToast()
  useFocusTrap(dialogRef)

  useEffect(() => {
    void mint.loadQuote()
    // Once, on open. `loadQuote` is stable, but re-quoting on every render
    // would hammer the price feed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Handing the finished profile back closes the loop without a page reload,
  // so the sheet behind the dialog shows the mint immediately.
  useEffect(() => {
    if (mint.phase !== 'done' || !mint.profile) return
    onMinted(mint.profile)
    // The dialog stays open on its receipt; this is the note for after it closes.
    toast('Your giftro is minted', 'success')
  }, [mint.phase, mint.profile, onMinted, toast])

  const customResult = useMemo(
    () => (selection === CUSTOM ? parseCustomDonation(custom) : null),
    [custom, selection],
  )

  const cents =
    selection === CUSTOM ? (customResult?.ok ? customResult.cents : null) : selection

  const busy = mint.phase === 'signing' || mint.phase === 'confirming'
  const lamports =
    cents !== null && mint.quote ? Math.ceil(mint.quote.lamportsPerCent * cents) : 0

  // The wallet stack may have been mounted by the click that opened this, so
  // `signer` is legitimately null for the moment autoConnect takes.
  const { ready, signer, mismatched, walletAddress, address, connect } = mint.session
  const [connecting, setConnecting] = useState(false)

  const openConnect = () => {
    setConnecting(true)
    void connect().finally(() => setConnecting(false))
  }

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
          aria-label="Mint your giftro"
          className="cut-lg relative max-h-[90vh] w-full max-w-md overflow-y-auto border border-white/12 bg-[#08080f] p-5 shadow-[0_0_60px_rgba(0,0,0,0.6)]"
        >
          <div className="mb-4 flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-aqua-500" />
            <h2 className="flex-1 font-display text-[11px] tracking-[0.2em] text-white/80">
              {mint.phase === 'done' ? 'MINTED' : 'MINT YOUR GIFTRO'}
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

          {mint.phase === 'done' ? (
            <MintedPane outcome={mint.outcome} cluster={mint.quote?.config.cluster} onClose={onClose} />
          ) : /* `outcome` is set the moment the chain confirms, so a retry that
                flips the phase to `confirming` keeps this pane on screen rather
                than dropping the user back onto the tier picker mid-retry —
                which would look exactly like an invitation to mint twice. */
          mint.outcome ? (
            <UnconfirmedPane
              error={mint.error}
              retrying={mint.phase === 'confirming'}
              onRetry={() => void mint.retryConfirm()}
            />
          ) : (
            <>
              <p className="font-data text-[11px] leading-relaxed text-white/55">
                Your giftro is free and stays free. Minting turns it into a soulbound
                token in your wallet — yours permanently, and impossible to transfer
                away. The donation is optional and supports building and running
                Giftro.
              </p>

              {mint.quoteError ? (
                <p className="mt-4 cut-sm border border-pink-500/30 bg-pink-500/5 px-3 py-3 font-data text-[11px] text-pink-500">
                  {mint.quoteError}
                </p>
              ) : mint.loadingQuote || !mint.quote ? (
                <p className="mt-5 flex items-center gap-2 font-data text-[11px] text-white/55">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Pricing in SOL…
                </p>
              ) : (
                <>
                  <div className="mt-5 space-y-1.5">
                    {mint.quote.tiers.map((tier) => (
                      <TierRow
                        key={tier.cents}
                        label={tier.label}
                        blurb={tier.blurb}
                        sol={formatSol(tier.lamports)}
                        selected={selection === tier.cents}
                        onSelect={() => setSelection(tier.cents)}
                      />
                    ))}

                    <TierRow
                      label="CUSTOM"
                      blurb="anything above $1"
                      sol={selection === CUSTOM && cents !== null ? formatSol(lamports) : ''}
                      selected={selection === CUSTOM}
                      onSelect={() => setSelection(CUSTOM)}
                    />
                  </div>

                  {selection === CUSTOM && (
                    <div className="mt-2">
                      <input
                        type="text"
                        autoFocus
                        inputMode="decimal"
                        value={custom}
                        placeholder="$25"
                        aria-label="Custom donation amount in dollars"
                        aria-invalid={custom.trim() !== '' && customResult !== null && !customResult.ok}
                        aria-describedby="mint-custom-error"
                        onChange={(event) => setCustom(event.target.value)}
                        className="cut-sm w-full border border-white/12 bg-black/40 px-3 py-2 font-data text-[13px] text-white placeholder-white/55 transition focus:border-lavender-500 focus:shadow-[0_0_0_1px_var(--color-lavender-500)]"
                      />
                      {custom.trim() !== '' && customResult && !customResult.ok && (
                        <p
                          id="mint-custom-error"
                          role="alert"
                          className="mt-1.5 font-data text-[10px] text-pink-500"
                        >
                          {customMessage(customResult.reason)}
                        </p>
                      )}
                    </div>
                  )}

                  <CostNote lamports={lamports} cents={cents ?? 0} />

                  {/* Minting with the wrong wallet is the one mistake here that
                      costs money: the transaction would succeed and the asset
                      would belong to the connected wallet, but the API verifies
                      it against the *session* wallet — so it would be paid for
                      and then refused. Blocked rather than warned about. */}
                  {mismatched && (
                    <p className="mt-3 cut-sm border border-banana-500/30 bg-banana-500/5 px-3 py-2.5 font-data text-[10px] leading-relaxed text-banana-500">
                      {walletAddress && address
                        ? `Your wallet switched to ${shortAddress(walletAddress)}, but this giftro belongs to ${shortAddress(address)}. Switch back in your wallet, or sign in again as ${shortAddress(walletAddress)}.`
                        : 'The connected wallet is not the one this giftro belongs to.'}
                    </p>
                  )}

                  {mint.error && (
                    <p className="mt-3 font-data text-[10px] leading-relaxed text-pink-500">
                      {mint.error}
                    </p>
                  )}

                  <div className="mt-4 space-y-2">
                    {!signer ? (
                      <PrimaryButton
                        className="w-full"
                        disabled={!ready || connecting}
                        onClick={openConnect}
                      >
                        {!ready || connecting ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Wallet className="h-3.5 w-3.5" />
                        )}
                        {ready ? 'CONNECT WALLET' : 'FINDING YOUR WALLET…'}
                      </PrimaryButton>
                    ) : (
                      <>
                        <PrimaryButton
                          className="w-full"
                          disabled={busy || mismatched || cents === null}
                          onClick={() => cents !== null && void mint.mint(cents)}
                        >
                          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Heart className="h-3.5 w-3.5" />}
                          {mint.phase === 'signing'
                            ? 'APPROVE IN YOUR WALLET…'
                            : mint.phase === 'confirming'
                              ? 'RECORDING…'
                              : cents === null
                                ? 'ENTER AN AMOUNT'
                                : `MINT · DONATE ${formatUsd(cents)}`}
                        </PrimaryButton>

                        {/* Visible and plain, not hidden under the primary action. */}
                        <SecondaryButton
                          className="w-full"
                          disabled={busy || mismatched}
                          onClick={() => void mint.mint(NO_DONATION_CENTS)}
                        >
                          MINT WITHOUT DONATING
                        </SecondaryButton>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={onClose}
                      disabled={busy}
                      className="w-full py-1 font-data text-[10px] tracking-[0.14em] text-white/55 transition hover:text-white/70 disabled:opacity-40"
                    >
                      continue without minting
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </Portal>
  )
}

function TierRow({
  label,
  blurb,
  sol,
  selected,
  onSelect,
}: {
  label: string
  blurb: string
  sol: string
  selected: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`cut-sm flex w-full items-center gap-3 border px-3 py-2.5 text-start transition ${
        selected
          ? 'border-aqua-500/60 bg-aqua-500/10'
          : 'border-white/10 bg-black/30 hover:border-white/25'
      }`}
    >
      <span
        className={`font-display text-[12px] tracking-[0.14em] ${
          selected ? 'text-aqua-500' : 'text-white/75'
        }`}
      >
        {label}
      </span>
      <span className="flex-1 font-data text-[10px] text-white/55">{blurb}</span>
      {sol && <span className="font-data text-[10px] text-white/55">≈ {sol} SOL</span>}
      {selected && <Check className="h-3.5 w-3.5 shrink-0 text-aqua-500" />}
    </button>
  )
}

/**
 * The total, broken out. Rent is separated from the donation because they go to
 * different places — one to Solana, one to us — and rolling them into a single
 * figure would be quietly misleading about which is which.
 */
function CostNote({ lamports, cents }: { lamports: number; cents: number }) {
  return (
    <dl className="mt-4 space-y-1 border-t border-white/8 pt-3 font-data text-[10px]">
      <div className="flex justify-between text-white/55">
        <dt>network rent (to Solana, not us)</dt>
        <dd>≈ {formatSol(ASSET_RENT_LAMPORTS)} SOL</dd>
      </div>
      <div className="flex justify-between text-white/55">
        <dt>donation {cents === 0 ? '(skipped)' : `(${formatUsd(cents)})`}</dt>
        <dd>{lamports > 0 ? `${formatSol(lamports)} SOL` : '—'}</dd>
      </div>
      <div className="flex justify-between pt-1 text-white/70">
        <dt>total, about</dt>
        <dd>{formatSol(ASSET_RENT_LAMPORTS + lamports)} SOL</dd>
      </div>
    </dl>
  )
}

/**
 * On-chain but unrecorded — the one state where the user has paid and we have
 * nothing to show. The copy has to lead with "it worked", because it did, and
 * the retry must be for the *confirmation* only.
 */
function UnconfirmedPane({
  error,
  retrying,
  onRetry,
}: {
  error: string
  retrying: boolean
  onRetry: () => void
}) {
  return (
    <>
      <p className="cut-sm border border-banana-500/30 bg-banana-500/5 px-3 py-3 font-data text-[11px] leading-relaxed text-banana-500">
        {error}
      </p>
      <p className="mt-3 font-data text-[10px] leading-relaxed text-white/55">
        Your token is minted and in your wallet either way — this only affects
        whether your giftro shows it. Retrying will not mint again or charge you
        anything.
      </p>
      <PrimaryButton className="mt-4 w-full" onClick={onRetry} disabled={retrying}>
        {retrying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
        TRY AGAIN
      </PrimaryButton>
    </>
  )
}

function MintedPane({
  outcome,
  cluster,
  onClose,
}: {
  outcome: { asset: string; signature: string } | null
  cluster: string | undefined
  onClose: () => void
}) {
  const suffix = cluster && cluster !== 'mainnet-beta' ? `?cluster=${cluster}` : ''
  return (
    <>
      <p className="font-data text-[11px] leading-relaxed text-white/55">
        Done — your giftro is a soulbound token in your wallet, and it
        cannot be transferred away. Thank you for supporting Giftro.
      </p>

      {outcome && (
        <a
          href={`https://explorer.solana.com/address/${outcome.asset}${suffix}`}
          target="_blank"
          rel="noreferrer noopener"
          className="cut-sm mt-4 flex items-center gap-2 border border-white/10 bg-black/30 px-3 py-2.5 font-data text-[10px] text-white/55 transition hover:border-white/25 hover:text-white"
        >
          <ExternalLink className="h-3.5 w-3.5 shrink-0 text-aqua-500" />
          <span className="flex-1 truncate">{outcome.asset}</span>
          <span className="shrink-0 tracking-[0.14em] text-white/55">EXPLORER</span>
        </a>
      )}

      <PrimaryButton className="mt-4 w-full" onClick={onClose}>
        <Check className="h-3.5 w-3.5" /> DONE
      </PrimaryButton>
    </>
  )
}

function customMessage(reason: string): string {
  switch (reason) {
    case 'TOO_SMALL':
      return 'Custom amounts start just above $1 — the $1 button is right there.'
    case 'TOO_LARGE':
      return 'That is more than the maximum. Get in touch and we will sort it out.'
    case 'FRACTIONAL_CENTS':
      return 'Cents only — no fractions of a cent.'
    case 'NEGATIVE':
      return 'Amounts have to be positive.'
    default:
      return 'Enter an amount, like 25.'
  }
}
