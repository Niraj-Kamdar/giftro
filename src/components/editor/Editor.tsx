// The edit surface for a sheet: identity, banner and quests on one page.
//
// Gated by a connected wallet matching `profile.owner_id` — enforced for real
// in the PATCH/DELETE handlers (an ownerless profile is claimed by whoever
// saves first), this component only mirrors that check so a wallet that
// cannot save is told so up front instead of filling out a form that fails
// at the last step.

import { useMemo, useState } from 'react'
import { AccountControl } from '../account/AccountControl'
import {
  WalletGateConnect,
  WalletGateLoading,
  WalletGateMismatch,
  WalletGateSignIn,
} from '../auth/WalletGate'
import { ArrowLeft, Check, Loader2, Save, ScrollText, Sparkles, TrendingUp, User } from '../icons'
import { useWalletSession } from '../../hooks/useWalletSession'
import { WalletProvider } from '../providers/WalletProvider'
import { Wordmark } from '../Wordmark'
import { api } from '../../lib/api/client'
import { cardFromProfile } from '../../lib/card/render'
import type { Profile } from '../../lib/db/profile'
import type { Quest } from '../../lib/db/quest'
import { resolveBannerConfig, syncBannerToIdentity } from '../../lib/sheet/banner'
import { CardPreview } from '../sheet/CardExport'
import type { AnimationConfig } from '../../lib/types'
import { BannerForm } from '../forms/BannerForm'
import { FormError, PrimaryButton } from '../forms/controls'
import { commRows, identityForSave, type IdentityDraft } from '../forms/draft'
import { IdentityForm } from '../forms/IdentityForm'
import { MintCallout } from '../mint/MintLauncher'
import { AnalyticsPanel } from './AnalyticsPanel'
import { QuestEditor } from './QuestEditor'

type Tab = 'identity' | 'banner' | 'quests' | 'analytics'

const TABS: readonly { id: Tab; label: string; icon: typeof User }[] = [
  { id: 'identity', label: 'IDENTITY', icon: User },
  { id: 'banner', label: 'BANNER', icon: Sparkles },
  { id: 'quests', label: 'QUESTS', icon: ScrollText },
  { id: 'analytics', label: 'ANALYTICS', icon: TrendingUp },
]

/**
 * The sheet's edit affordances point at the thing they sit next to — the
 * banner's pencil links to `#banner`, the quest log's to `#quests`. Landing on
 * the identity tab and making you find the right one was a bug, not a default.
 */
function tabFromHash(): Tab {
  if (typeof window === 'undefined') return 'identity'
  const hash = window.location.hash.slice(1)
  return TABS.some((entry) => entry.id === hash) ? (hash as Tab) : 'identity'
}

function EditorForm({
  profile: initialProfile,
  quests: initialQuests,
}: {
  profile: Profile
  quests: Quest[]
}) {
  const {
    ready,
    connected,
    signedIn,
    signingIn,
    address,
    walletAddress,
    connect,
    signIn,
    switchWallet,
  } = useWalletSession()

  const [tab, setTab] = useState<Tab>(tabFromHash)
  const [profile, setProfile] = useState(initialProfile)
  const [quests, setQuests] = useState(initialQuests)

  const [identity, setIdentity] = useState<IdentityDraft>({
    displayName: profile.displayName,
    title: profile.title ?? '',
    bio: profile.bio ?? '',
    joinedOn: profile.joinedOn,
    comms: commRows(profile.comms),
  })

  // The banner's role line and socials are identity, so they are re-derived
  // here rather than kept in step by hand — on load, because a stored banner
  // can predate the comms it should be typing, and on every identity edit.
  const [banner, setBanner] = useState<AnimationConfig>(() =>
    syncBannerToIdentity(resolveBannerConfig(profile.bannerConfig), {
      title: profile.title ?? '',
      comms: commRows(profile.comms),
    }),
  )

  const updateIdentity = (next: IdentityDraft) => {
    setIdentity(next)
    setBanner((current) => syncBannerToIdentity(current, next))
  }

  // Built from the draft rather than the saved profile, so the preview shows
  // the edit you are making and not the one you last pressed SAVE on.
  const card = useMemo(
    () =>
      cardFromProfile({
        ...profile,
        displayName: identity.displayName,
        title: identity.title,
        bio: identity.bio,
        comms: identity.comms,
      }),
    [profile, identity],
  )

  const openTab = (next: Tab) => {
    setTab(next)
    // replaceState rather than assigning location.hash: the same link should
    // reopen the same tab, without pushing a history entry per click.
    window.history.replaceState(null, '', `#${next}`)
  }

  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})

  const saveProfile = async (
    patch: Record<string, unknown>,
  ): Promise<{ ok: boolean; error?: string }> => {
    setSaving(true)
    setSaved(false)
    setError('')
    setFieldErrors({})

    const result = await api.patch<Profile>(
      `/api/profile/${encodeURIComponent(profile.handle)}`,
      patch,
    )

    setSaving(false)
    if (!result.ok) {
      setError(result.error.message)
      setFieldErrors(result.error.fields)
      return { ok: false, error: result.error.message }
    }

    setProfile(result.value)
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
    return { ok: true }
  }

  if (!ready) return <WalletGateLoading />
  // `signedIn` is asked before `connected` because it is the stronger fact:
  // the session cookie is what the PATCH handler actually checks, and it
  // resolves long before an embedded wallet finishes booting. Asking the other
  // way round told a signed-in visitor to connect a wallet they had already
  // connected, for as long as Privy took to start.
  if (!signedIn) {
    // `connected || signingIn`: an embedded wallet signs itself in the moment
    // it appears, and the prompt is what shows that happening — dropping back
    // to CONNECT mid-flight would offer a picker for a wallet already here.
    return connected || signingIn ? (
      // Not "the wallet you just connected": a refresh lands back here with the
      // wallet reconnected by itself, and "just" would then be describing
      // something that happened before the page did.
      <WalletGateSignIn
        message={`Verify your wallet to edit giftro.fun/${profile.handle}.`}
        address={walletAddress}
        onSignIn={signIn}
        onSwitchWallet={switchWallet}
        signingIn={signingIn}
      />
    ) : (
      <WalletGateConnect
        message={`Connect the wallet that owns giftro.fun/${profile.handle} to edit it.`}
        onConnect={connect}
      />
    )
  }
  // An ownerless profile (never saved to since the gate went live) is fair
  // game — the first save claims it. Only a profile someone else already
  // claimed is off limits.
  if (profile.ownerId && profile.ownerId !== address) {
    return (
      <WalletGateMismatch
        message={`The wallet you're signed in with doesn't own giftro.fun/${profile.handle}.`}
        address={address}
        onSwitchWallet={switchWallet}
      />
    )
  }

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#04040a] text-white">
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="deco-grid absolute inset-0" />
        <div className="deco-scan absolute inset-0 opacity-40" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_25%,#04040a_92%)]" />
      </div>

      <header className="sticky top-0 z-30 border-b border-white/8 bg-[#05050b]/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center gap-2 px-3 py-2 sm:gap-3 sm:px-4">
          <a href="/" className="flex min-h-11 shrink-0 items-center">
            <Wordmark />
          </a>
          <span className="hidden h-4 w-px shrink-0 bg-white/15 md:block" />
          <span className="hidden shrink-0 font-data text-[10px] tracking-[0.24em] text-white/55 md:block">
            EDITING giftro.fun/{profile.handle}
          </span>

          <span className="flex-1" />

          <a
            href={`/${profile.handle}`}
            className="cut-sm slab flex shrink-0 items-center gap-1.5 px-2.5 py-1.5 font-display text-[10px] tracking-[0.2em] text-white/65 transition hover:text-white"
          >
            <ArrowLeft className="h-3 w-3" />
            <span className="hidden lg:inline">VIEW GIFTRO</span>
          </a>
          <AccountControl />
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-5xl px-4 py-7 md:px-6">
        {/* Everything past the gate above is the owner, so this needs no
            `isOwner` of its own — reaching this line already proved it. */}
        {!profile.mint && (
          <div className="mb-6">
            <MintCallout profile={profile} onMinted={setProfile} />
          </div>
        )}

        <nav className="mb-7 flex flex-wrap gap-1.5">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => openTab(id)}
              className={`cut-sm flex items-center gap-1.5 border px-3 py-1.5 font-display text-[10px] tracking-[0.18em] transition ${
                tab === id
                  ? 'border-aqua-500/45 bg-aqua-500/12 text-aqua-500'
                  : 'border-white/10 bg-black/30 text-white/55 hover:text-white/75'
              }`}
            >
              <Icon className="h-3 w-3" />
              {label}
              {id === 'quests' && (
                <span className="font-data text-white/55">{quests.length}</span>
              )}
            </button>
          ))}
        </nav>

        {tab === 'identity' && (
          <section>
            <Heading>IDENTITY</Heading>
            {/*
              The form is a column of short fields, so on a desktop it left half
              the page empty. What goes in the gap is the card these fields
              print to — it moves as you type, which makes the preview the
              answer to "what is this for" rather than decoration.
            */}
            <div className="grid gap-7 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start lg:gap-8">
              <div>
                <IdentityForm
                  draft={identity}
                  onChange={updateIdentity}
                  errors={fieldErrors}
                  kindLabel={profile.kind === 'ORG' ? 'this org' : 'you'}
                />
                <SaveRow
                  saving={saving}
                  saved={saved}
                  error={error}
                  onSave={() => saveProfile(identityForSave(identity))}
                />
              </div>

              <div className="lg:sticky lg:top-24">
                <CardPreview card={card} />
              </div>
            </div>
          </section>
        )}

        {tab === 'banner' && (
          <section>
            <Heading>BANNER</Heading>
            {/*
              The banner's save goes inside the form, against the preview. The
              options column runs past the fold, so a save row after the form
              was below everything and easy to miss.
            */}
            <BannerForm
              config={banner}
              onChange={setBanner}
              handle={profile.handle}
              onAssetSaved={saveProfile}
              actions={
                <SaveRow
                  saving={saving}
                  saved={saved}
                  error={error}
                  onSave={() => saveProfile({ bannerConfig: banner })}
                  className="mt-3"
                />
              }
            />
          </section>
        )}

        {tab === 'quests' && (
          <section>
            <Heading>QUEST LOG</Heading>
            <QuestEditor handle={profile.handle} quests={quests} onQuestsChange={setQuests} />
          </section>
        )}

        {tab === 'analytics' && (
          <section>
            <Heading>ANALYTICS</Heading>
            {/* Only reachable past the owner gate above, and the API it reads
                checks the same ownership again with the session cookie. */}
            <AnalyticsPanel handle={profile.handle} />
          </section>
        )}
      </main>
    </div>
  )
}

export function Editor(props: { profile: Profile; quests: Quest[] }) {
  return (
    <WalletProvider>
      <EditorForm {...props} />
    </WalletProvider>
  )
}

function Heading({ children }: { children: string }) {
  return (
    <h1 className="mb-5 font-display text-xl font-bold tracking-tight md:text-2xl">{children}</h1>
  )
}

function SaveRow({
  saving,
  saved,
  error,
  onSave,
  className = 'mt-7',
}: {
  saving: boolean
  saved: boolean
  error: string
  onSave: () => void
  className?: string
}) {
  return (
    <div className={`${className} space-y-3`}>
      {error && <FormError message={error} />}
      <div className="flex items-center gap-3">
        <PrimaryButton onClick={onSave} disabled={saving}>
          {saving ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> SAVING
            </>
          ) : (
            <>
              <Save className="h-3.5 w-3.5" /> SAVE
            </>
          )}
        </PrimaryButton>
        {saved && (
          <span className="flex items-center gap-1.5 font-data text-[11px] text-aqua-500">
            <Check className="h-3.5 w-3.5" /> saved
          </span>
        )}
      </div>
    </div>
  )
}
