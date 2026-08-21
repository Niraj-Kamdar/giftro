/**
 * The two ways into the mint dialog, and the lazy boundary they share.
 *
 * `MintDialog` pulls in Umi and the Metaplex Core client — a large dependency
 * that only matters to somebody who is actually minting. The sheet is
 * server-rendered and hydrated on every visit (`client:load`, see CLAUDE.md),
 * so importing it eagerly would put a Solana transaction stack in front of
 * every reader of every public profile. `React.lazy` keeps it in its own chunk,
 * fetched on the click that needs it and never evaluated during SSR.
 *
 * The wallet stack underneath it is loaded the same way, and for the same
 * reason. A sheet mounts no `WalletProvider` — `AccountControl` is the only
 * other thing on the page that needs one and it mounts its own on click, see
 * the note there. So this does too, but only where there is not one already:
 * the editor wraps its whole island in one, and nesting a second Privy provider
 * inside it would mean two of everything.
 */

import { Suspense, lazy, useContext, useEffect, useRef, useState } from 'react'
import { Heart, Loader2, Sparkles } from '../icons'
import { WalletSessionContext } from '../../hooks/useWalletSession'
import { api } from '../../lib/api/client'
import type { Profile } from '../../lib/db/profile'
import type { MintTarget } from './useMint'

const MintDialog = lazy(() =>
  import('./MintDialog').then((module) => ({ default: module.MintDialog })),
)

const WalletProvider = lazy(() =>
  import('../providers/WalletProvider').then((module) => ({ default: module.WalletProvider })),
)

function targetOf(profile: Profile): MintTarget {
  return { id: profile.id, handle: profile.handle, displayName: profile.displayName }
}

/**
 * Shared plumbing: hold the open state, render the dialog behind Suspense, and
 * hand the updated profile back up so the sheet reflects the mint without a
 * reload.
 */
function useDialog(onMinted: (profile: Profile) => void, initiallyOpen = false) {
  const [open, setOpen] = useState(initiallyOpen)
  const hasWalletStack = useContext(WalletSessionContext) !== null

  const render = (profile: Profile) => {
    if (!open) return null

    const dialog = (
      <MintDialog target={targetOf(profile)} onClose={() => setOpen(false)} onMinted={onMinted} />
    )

    return (
      <Suspense fallback={null}>
        {hasWalletStack ? dialog : <WalletProvider>{dialog}</WalletProvider>}
      </Suspense>
    )
  }

  return { open, setOpen, render }
}

/**
 * The call to action on an owner's own unminted sheet.
 *
 * **Owner-only, by construction** — the caller decides, from `useIsOwner`, and
 * a visitor is never rendered this. Somebody reading a profile has no business
 * being asked to mint it; they cannot, and it would read as a paywall on a page
 * that is free.
 */
export const MINT_INTENT_PARAM = 'mint'

/**
 * Onboarding finishes by sending people to their own sheet with `?mint=1`, so
 * the offer arrives *on the finished sheet* rather than as another wizard step
 * — they see the thing they just made behind the dialog, which is the best
 * argument for minting it.
 *
 * Read in a lazy initializer rather than an effect, so the dialog's open state
 * starts correct instead of being flipped by a second render. Safe despite the
 * sheet being server-rendered: this component is only mounted when `useIsOwner`
 * is true, which cannot happen until the session check resolves on the client —
 * so the initializer never runs during SSR or hydration. The `typeof window`
 * guard is belt-and-braces for anywhere that stops being true.
 *
 * The param is stripped once consumed, so a refresh — or a link someone copied
 * out of the address bar — does not reopen it.
 */
function useMintIntent(): boolean {
  const [intent] = useState(
    () =>
      typeof window !== 'undefined' &&
      new URL(window.location.href).searchParams.has(MINT_INTENT_PARAM),
  )

  useEffect(() => {
    if (!intent) return
    const url = new URL(window.location.href)
    url.searchParams.delete(MINT_INTENT_PARAM)
    window.history.replaceState({}, '', url.pathname + url.search + url.hash)
  }, [intent])

  return intent
}

/**
 * Reconciled once per page load, not once per mount — remounting the callout
 * is not new information about the chain.
 */
const reconciled = new Set<string>()

/**
 * Self-healing: when an owner lands on their own unminted sheet, ask the server
 * to go and look at the chain.
 *
 * A mint is a fact from the moment its transaction confirms. Everything between
 * that moment and our database — the tab staying open, the POST landing, the
 * Worker being up — is plumbing, and none of it gets a vote on whether somebody
 * paid for an asset. So the owner's own visit re-asks, and a mint we never
 * heard about appears on its own.
 *
 * The cost is one DAS lookup per owner visit to an unminted sheet, which is
 * accepted deliberately: it is owner-only by construction (the caller renders
 * this from `useIsOwner`) and stops the moment a mint is found, so it never
 * touches a stranger reading a profile.
 */
function useReconcile(profile: Profile, onMinted: (profile: Profile) => void) {
  const notify = useRef(onMinted)
  useEffect(() => {
    notify.current = onMinted
  }, [onMinted])

  const minted = Boolean(profile.mint)
  const { handle } = profile

  useEffect(() => {
    if (minted || reconciled.has(handle)) return
    reconciled.add(handle)

    let alive = true
    // `{}` is the reconcile request: no asset id, because the whole point is
    // that this works when nothing remembers one. A negative answer is the
    // normal case and says nothing worth showing.
    void api.post<Profile>(`/api/mint/${handle}`, {}).then((result) => {
      if (alive && result.ok && result.value.mint) notify.current(result.value)
    })

    return () => {
      alive = false
    }
  }, [handle, minted])
}

export function MintCallout({
  profile,
  onMinted,
}: {
  profile: Profile
  onMinted: (profile: Profile) => void
}) {
  const dialog = useDialog(onMinted, useMintIntent())
  useReconcile(profile, onMinted)

  return (
    <>
      {/* `lg:col-span-12` because `Shell` lays its children out on a 12-column
          grid — a bare div would sit in one column and read as a broken panel. */}
      <div className="cut-sm flex flex-col items-start gap-3 border border-aqua-500/25 bg-gradient-to-r from-aqua-500/10 via-sky-500/5 to-transparent px-4 py-3 sm:flex-row sm:items-center lg:col-span-12">
        <Sparkles className="hidden h-4 w-4 shrink-0 text-aqua-500 sm:block" />
        <div className="flex-1">
          <div className="font-display text-[11px] tracking-[0.2em] text-white/80">
            MINT THIS GIFTRO
          </div>
          <p className="mt-0.5 font-data text-[10px] leading-relaxed text-white/45">
            Only you can see this. Your giftro works fine as it is — minting makes
            it a soulbound token in your wallet, and the optional donation keeps
            Giftro running.
          </p>
        </div>
        <button
          type="button"
          onClick={() => dialog.setOpen(true)}
          className="cut-sm flex w-full shrink-0 items-center justify-center gap-2 bg-gradient-to-r from-aqua-500 via-sky-500 to-lavender-500 px-4 py-2 font-display text-[10px] font-semibold tracking-[0.2em] text-black transition hover:brightness-110 sm:w-auto"
        >
          {/* The dialog arrives over the network — the wallet stack and the
              Solana client are both chunks this click is what fetches. Without
              this the button looks broken for as long as that takes. */}
          {dialog.open ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Heart className="h-3.5 w-3.5" />
          )}
          MINT
        </button>
      </div>

      {dialog.render(profile)}
    </>
  )
}

/**
 * The share-strip button. Unlike the callout this is rendered for everyone, so
 * it explains itself differently depending on who is looking: an owner can
 * mint, a visitor is told what the badge means rather than being sold anything.
 */
export function MintButton({
  profile,
  isOwner,
  onMinted,
}: {
  profile: Profile
  isOwner: boolean
  onMinted: (profile: Profile) => void
}) {
  const dialog = useDialog(onMinted)

  if (profile.mint) {
    return (
      <span
        title="This giftro is a soulbound token — it cannot be transferred."
        className="cut-sm flex items-center gap-2 border border-aqua-500/40 bg-aqua-500/10 px-4 py-2 font-display text-[11px] tracking-[0.2em] text-aqua-500"
      >
        <Sparkles className="h-3.5 w-3.5" /> MINTED
      </span>
    )
  }

  if (!isOwner) {
    return (
      <span
        title="Only the owner of this giftro can mint it."
        className="cut-sm flex items-center gap-2 border border-white/8 px-4 py-2 font-display text-[11px] tracking-[0.2em] text-white/25"
      >
        <Sparkles className="h-3.5 w-3.5" /> NOT MINTED
      </span>
    )
  }

  return (
    <>
      <button
        type="button"
        onClick={() => dialog.setOpen(true)}
        className="cut-sm flex items-center gap-2 bg-gradient-to-r from-aqua-500 via-sky-500 to-lavender-500 px-4 py-2 font-display text-[11px] font-semibold tracking-[0.2em] text-black transition hover:brightness-110"
      >
        {dialog.open ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Sparkles className="h-3.5 w-3.5" />
        )}
        MINT CHARACTER
      </button>

      {dialog.render(profile)}
    </>
  )
}
