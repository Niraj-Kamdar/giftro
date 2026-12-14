/**
 * The mint, as a state machine.
 *
 * Four steps, and the order is the point: quote, sign, confirm, done. The
 * middle step spends real money, which shapes every decision here —
 *
 * - The **quote comes from the server**, so the SOL figure shown is one we
 *   produced and can bound. It expires, and a stale quote is re-fetched rather
 *   than used.
 * - The **transaction module is imported lazily**, inside `mint()`. Umi and the
 *   Core client are large, and a sheet is server-rendered and read by people
 *   who will never mint. They should not download a minting stack to look at a
 *   profile.
 * - If the chain succeeds and *our* POST fails, the mint still happened. That
 *   is the one genuinely bad state, so it gets its own phase (`unconfirmed`)
 *   holding the signature and asset, and a retry that re-sends only the
 *   confirmation — never the transaction.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { useWalletSession } from '../../hooks/useWalletSession'
import { api } from '../../lib/api/client'
import type { Profile } from '../../lib/db/profile'
import { type PublicMintConfig, metadataPath } from '../../lib/mint/config'
import type { DonationTier } from '../../lib/mint/donation'
import { isQuoteStale } from '../../lib/mint/price'

export type MintQuote = {
  config: PublicMintConfig
  solUsd: number
  /** Unix seconds. */
  expiresAt: number
  tiers: (DonationTier & { lamports: number })[]
  lamportsPerCent: number
  maxCents: number
}

export type MintPhase =
  | 'idle'
  /** Asking the wallet to sign; the user is looking at their extension. */
  | 'signing'
  /** Signed and confirmed on-chain; telling our API about it. */
  | 'confirming'
  /** On-chain but not recorded here. Retryable, and must not re-mint. */
  | 'unconfirmed'
  | 'done'

export type MintState = {
  quote: MintQuote | null
  quoteError: string
  loadingQuote: boolean
  phase: MintPhase
  error: string
  /** Set from `done`, so the caller can update the sheet without a reload. */
  profile: Profile | null
  /** Present from `unconfirmed` onwards — the proof the mint happened. */
  outcome: { asset: string; signature: string } | null
}

/** Kept out of state: re-sending the confirmation must reuse the exact values. */
type PendingConfirmation = {
  asset: string
  signature: string
  donationCents: number
  donationLamports: number
}

/**
 * The `unconfirmed` window has to survive a reload.
 *
 * Between the chain confirming and our API recording it, somebody has paid for
 * an asset the profile does not know about. Holding that only in React state
 * meant a refresh stranded a real, paid-for mint: the retry button went with
 * the state, and the only route left was minting — and paying — a second time.
 *
 * One small object in `localStorage`, keyed by profile so two sheets cannot
 * collide, written the moment the chain confirms and removed the moment the
 * API accepts it. It grants nothing: a resumed confirmation is verified against
 * the chain and the session exactly like a fresh one, so the worst a forged
 * entry achieves is a 409.
 */
const PENDING_KEY = 'giftro:pending-mint:'

/** Also the SSR guard — `localStorage` is simply not there, and that throws. */
function loadPending(profileId: string): PendingConfirmation | null {
  try {
    const raw = localStorage.getItem(PENDING_KEY + profileId)
    if (!raw) return null
    const parsed = JSON.parse(raw) as PendingConfirmation
    return typeof parsed.asset === 'string' && typeof parsed.signature === 'string' ? parsed : null
  } catch {
    return null
  }
}

function savePending(profileId: string, body: PendingConfirmation | null): void {
  try {
    if (body) localStorage.setItem(PENDING_KEY + profileId, JSON.stringify(body))
    else localStorage.removeItem(PENDING_KEY + profileId)
  } catch {
    // A browser refusing storage still mints fine; it just cannot resume.
  }
}

export type MintTarget = {
  /** Stable id — what the metadata URL is keyed by, so a rename cannot break it. */
  id: string
  handle: string
  displayName: string
}

export function useMint(target: MintTarget) {
  const { id: profileId, handle, displayName } = target
  // The session, not `useWallet()` — the embedded wallet is not an adapter, and
  // the sheet mounts no adapter provider at all. See `TransactionSigner`.
  const session = useWalletSession()
  const { signer } = session

  // Read once, in a lazy initializer, so a mint left unrecorded by an earlier
  // visit reopens straight onto its retry rather than onto the tier picker —
  // which would look exactly like an invitation to mint a second time.
  const [resumed] = useState(() => loadPending(profileId))
  const [state, setState] = useState<MintState>(() => ({
    quote: null,
    quoteError: '',
    loadingQuote: false,
    phase: resumed ? 'unconfirmed' : 'idle',
    error: resumed
      ? 'Your mint went through last time, but we could not record it. Nothing will be charged again.'
      : '',
    profile: null,
    outcome: resumed && { asset: resumed.asset, signature: resumed.signature },
  }))

  const pending = useRef<PendingConfirmation | null>(resumed)
  // Guards every `setState` after an await: a dialog can be closed mid-mint,
  // and React warns loudly about setting state on an unmounted tree.
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const patch = useCallback((next: Partial<MintState>) => {
    if (alive.current) setState((current) => ({ ...current, ...next }))
  }, [])

  const loadQuote = useCallback(async () => {
    patch({ loadingQuote: true, quoteError: '' })
    const result = await api.get<MintQuote>('/api/mint/quote')
    if (result.ok) {
      patch({ quote: result.value, loadingQuote: false })
    } else {
      patch({
        loadingQuote: false,
        quoteError:
          result.error.code === 'MINT_UNAVAILABLE'
            ? result.error.message
            : 'Could not get a price. Try again in a moment.',
      })
    }
  }, [patch])

  /** Sends the confirmation for an already-signed mint. Never signs anything. */
  const confirm = useCallback(async (): Promise<boolean> => {
    const body = pending.current
    if (!body) return false

    patch({ phase: 'confirming', error: '' })
    const result = await api.post<Profile>(`/api/mint/${handle}`, body)

    if (result.ok) {
      pending.current = null
      savePending(profileId, null)
      patch({ phase: 'done', profile: result.value, error: '' })
      return true
    }

    // The asset is real; the indexer just has not seen it. Stay retryable and
    // say so, rather than reporting a failure that did not happen.
    const message =
      result.error.status === 409 && result.error.code === 'MINT_UNVERIFIED'
        ? 'Your mint went through — Solana just has not indexed it yet. Try again in a few seconds.'
        : result.error.message

    patch({ phase: 'unconfirmed', error: message })
    return false
  }, [handle, patch, profileId])

  const mint = useCallback(
    async (donationCents: number) => {
      const quote = state.quote
      if (!quote) return
      // The server said when the rate stops being a promise. Signing after
      // that would charge against a number nobody can still honour, so the
      // stale quote is dropped and refreshed instead of used.
      if (isQuoteStale(quote.expiresAt)) {
        patch({ error: 'That price quote expired. Fetching a fresh one…' })
        await loadQuote()
        return
      }
      if (!signer) {
        patch({ error: 'Connect a wallet first.' })
        return
      }

      const donationLamports = Math.ceil(quote.lamportsPerCent * donationCents)

      patch({ phase: 'signing', error: '' })
      try {
        // Lazy: this import is the whole Solana minting stack.
        const { mintCharacterSheet } = await import('../../lib/mint/transaction')

        const outcome = await mintCharacterSheet({
          config: quote.config,
          signer,
          name: displayName,
          uri: metadataUri(profileId),
          donationLamports,
        })

        // Persist *before* the confirmation is attempted, not after it fails:
        // the tab can be closed between the two, and by this point the money
        // has already left.
        pending.current = { ...outcome, donationCents, donationLamports }
        savePending(profileId, pending.current)
        patch({ outcome })
        await confirm()
      } catch (error) {
        patch({ phase: 'idle', error: mintErrorMessage(error) })
      }
    },
    [confirm, displayName, loadQuote, patch, state.quote, profileId, signer],
  )

  return { ...state, session, loadQuote, mint, retryConfirm: confirm }
}

/**
 * The asset's permanent metadata URL, keyed by profile id — a handle can be
 * renamed (org approval does exactly that), and the asset stores this string
 * forever with no way to update it.
 *
 * Read off `window.location.origin` rather than hardcoded, so a mint made on a
 * preview deployment points at that deployment instead of at production.
 */
function metadataUri(profileId: string): string {
  return `${window.location.origin}${metadataPath(profileId)}`
}

/** Wallet rejections are the common case and should not read like a crash. */
function mintErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)

  if (/user rejected|rejected the request|declined|denied/i.test(message)) {
    return 'You cancelled the transaction. Nothing was charged.'
  }
  if (/insufficient|not enough|0x1\b/i.test(message)) {
    return 'Not enough SOL in that wallet to cover the mint and the donation.'
  }
  if (/blockhash|expired|timed out|timeout/i.test(message)) {
    return 'The transaction expired before it confirmed. Nothing was charged — try again.'
  }
  return message || 'The mint failed. Nothing was charged.'
}
