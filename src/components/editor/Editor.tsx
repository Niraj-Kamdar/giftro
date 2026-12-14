// The edit surface for a sheet: identity, banner and quests on one page.
//
// Gated by a connected wallet matching `profile.owner_id` — enforced for real
// in the PATCH/DELETE handlers (an ownerless profile is claimed by whoever
// saves first), this component only mirrors that check so a wallet that
// cannot save is told so up front instead of filling out a form that fails
// at the last step.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AccountControl } from '../account/AccountControl'
import {
  WalletGateConnect,
  WalletGateLoading,
  WalletGateMismatch,
  WalletGateSignIn,
} from '../auth/WalletGate'
import { ArrowLeft, Check, Eye, ImagePlus, Loader2, Save, ScrollText, Sparkles, TrendingUp, User } from '../icons'
import { useWalletSession } from '../../hooks/useWalletSession'
import { useSubmitGuard } from '../../hooks/useSubmitGuard'
import { useUnsavedChanges } from '../../hooks/useUnsavedChanges'
import { WalletProvider } from '../providers/WalletProvider'
import { Wordmark } from '../Wordmark'
import { api } from '../../lib/api/client'
import { cardFromProfile } from '../../lib/card/render'
import type { Profile } from '../../lib/db/profile'
import type { Quest } from '../../lib/db/quest'
import { resolveBannerConfig, syncBannerToIdentity } from '../../lib/sheet/banner'
import { avatarSeed, publicQuests } from '../../lib/sheet/view'
import { deriveCompleteness, type Completeness } from '../../lib/sheet/completeness'
import { resolveSections } from '../../lib/sheet/sections'
import type { ProfileSection } from '../../lib/validation/profile'
import { isEditableTarget, hasOpenModal } from '../../lib/shortcuts'
import {
  appearanceForSave,
  LAYOUTS,
  resolveAppearance,
  sheetTheme,
  TYPE_SCALES,
  type Appearance,
  type LayoutId,
  type ThemeId,
  type TypeScale,
} from '../../lib/sheet/appearance'
import { themeOptions, type ThemeOption } from '../../lib/growth/themes'
import { ThemePicker } from '../growth/ThemePicker'
import { ReferralPanel } from '../growth/ReferralPanel'
import { ShareLinksPanel } from '../growth/ShareLinksPanel'
import { CardPreview } from '../sheet/CardExport'
import { Sheet } from '../sheet/Sheet'
import type { AnimationConfig } from '../../lib/types'
import { BannerForm } from '../forms/BannerForm'
import { Choice, ColorField, Field, FormError, PrimaryButton } from '../forms/controls'
import { commRows, identityForSave, type IdentityDraft } from '../forms/draft'
import { IdentityForm } from '../forms/IdentityForm'
import { MintCallout } from '../mint/MintLauncher'
import { Tour } from '../Tour'
import type { TourStep } from '../../lib/tour'
import { ErrorBoundary } from '../ui/ErrorBoundary'
import { ToastProvider } from '../feedback/Toast'
import { useToast } from '../feedback/toast-context'
import { AnalyticsPanel } from './AnalyticsPanel'
import { QuestEditor } from './QuestEditor'
import { SectionsEditor } from './SectionsEditor'

type Tab = 'identity' | 'banner' | 'appearance' | 'quests' | 'sections' | 'analytics'

const TABS: readonly { id: Tab; label: string; icon: typeof User }[] = [
  { id: 'identity', label: 'IDENTITY', icon: User },
  { id: 'banner', label: 'BANNER', icon: Sparkles },
  { id: 'appearance', label: 'APPEARANCE', icon: ImagePlus },
  { id: 'quests', label: 'QUESTS', icon: ScrollText },
  { id: 'sections', label: 'SECTIONS', icon: ScrollText },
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

/**
 * The identity draft a saved profile starts as. Shared with the unsaved guard's
 * baseline, so "what was saved" and "what the form opened with" cannot drift.
 */
function identityFromProfile(profile: Profile, skills: string[]): IdentityDraft {
  return {
    displayName: profile.displayName,
    title: profile.title ?? '',
    bio: profile.bio ?? '',
    joinedOn: profile.joinedOn,
    comms: commRows(profile.comms),
    skills,
    pronouns: profile.pronouns ?? '',
    location: profile.location ?? '',
    timezone: profile.timezone ?? '',
    availability: profile.availability ?? '',
  }
}

/** Which PATCH keys count as "the identity draft was saved". */
const IDENTITY_KEYS = [
  'displayName',
  'title',
  'bio',
  'joinedOn',
  'comms',
  'skills',
  'pronouns',
  'location',
  'timezone',
  'availability',
] as const

function EditorForm({
  profile: initialProfile,
  quests: initialQuests,
  skills: initialSkills,
}: {
  profile: Profile
  quests: Quest[]
  skills: string[]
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
  const toast = useToast()

  const [tab, setTab] = useState<Tab>(tabFromHash)
  const [profile, setProfile] = useState(initialProfile)
  const [quests, setQuests] = useState(initialQuests)

  // One draft for the whole appearance blob: the identity tab writes the
  // avatar into it, the appearance tab writes everything else, and either
  // SAVE persists the lot.
  const [appearance, setAppearance] = useState<Appearance>(() =>
    resolveAppearance(initialProfile.appearance),
  )

  // F-107: the ownership half of the theme picker. The catalog is code; this
  // is only which premium entries this profile already owns or has pending.
  // It starts fully locked, so the first paint can never show a paid theme as
  // available before the server has answered.
  const [themeCatalog, setThemeCatalog] = useState<ThemeOption[]>(() => themeOptions([]))

  const [identity, setIdentity] = useState<IdentityDraft>(() =>
    identityFromProfile(profile, initialSkills),
  )

  // F-007: the section list is its own draft, saved by the sections tab. It is
  // kept here rather than in that tab so the visitor preview and the
  // completeness meter can see unsaved edits too.
  const [sections, setSections] = useState<ProfileSection[]>(() =>
    resolveSections(initialProfile.sections),
  )
  const [visitor, setVisitor] = useState(false)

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

  // ── Unsaved-changes guard (X-143) ────────────────────────────────────────
  // One baseline per saved part, not one for the whole page: saving the
  // identity tab must not mark an unsaved appearance edit as clean.
  const [baseline, setBaseline] = useState(() => ({
    identity: JSON.stringify(identityForSave(identity)),
    appearance: JSON.stringify(appearanceForSave(appearance)),
    sections: JSON.stringify(sections),
    banner: JSON.stringify(banner),
  }))

  const dirty = useMemo(
    () =>
      baseline.identity !== JSON.stringify(identityForSave(identity)) ||
      baseline.appearance !== JSON.stringify(appearanceForSave(appearance)) ||
      baseline.sections !== JSON.stringify(sections) ||
      baseline.banner !== JSON.stringify(banner),
    [baseline, identity, appearance, sections, banner],
  )

  // Reloads, closed tabs, and links out of the editor all ask first.
  useUnsavedChanges(dirty)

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

  const openTab = useCallback((next: Tab) => {
    setTab(next)
    // replaceState rather than assigning location.hash: the same link should
    // reopen the same tab, without pushing a history entry per click.
    window.history.replaceState(null, '', `#${next}`)
  }, [])

  // F-147: 1-5 switch tabs, matching the order of TABS and the shortcut help.
  // Ignored while typing, and with a modifier held so ⌘1 stays the browser's.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (isEditableTarget(event.target as HTMLElement | null)) return
      if (hasOpenModal()) return

      const next = TABS[Number(event.key) - 1]
      if (!next) return
      event.preventDefault()
      openTab(next.id)
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [openTab])

  // Ownership comes from the API once the session is real. A failed read
  // leaves every premium theme locked, which is the safe direction: the schema
  // refuses the save anyway, so the picker must not pretend otherwise.
  useEffect(() => {
    if (!signedIn) return
    let cancelled = false
    api.get<{ themes: ThemeOption[] }>('/api/themes').then((result) => {
      if (!cancelled && result.ok) setThemeCatalog(result.value.themes)
    })
    return () => {
      cancelled = true
    }
  }, [signedIn])

  const purchaseTheme = async (themeId: ThemeId) => {
    const result = await api.post<{ themeId: string; status: string; priceCents: number }>(
      `/api/themes/${themeId}/purchase`,
      {},
    )
    if (!result.ok) return
    setThemeCatalog((current) =>
      current.map((entry) =>
        entry.id === themeId
          ? { ...entry, status: result.value.status as ThemeOption['status'] }
          : entry,
      ),
    )
  }

  // F-013: derived from the drafts, so the meter moves as you type rather than
  // only after a save -- and it can never disagree with what the form shows.
  const completeness = useMemo(
    () =>
      deriveCompleteness({
        displayName: identity.displayName,
        title: identity.title,
        bio: identity.bio,
        commCount: identity.comms.filter((comm) => comm.handle.trim()).length,
        skillCount: identity.skills.length,
        questCount: quests.length,
        hasAvatar: Boolean(appearance.avatarUrl),
        sectionCount: sections.length,
        availability: identity.availability,
      }),
    [identity, quests.length, appearance.avatarUrl, sections.length],
  )

  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  // The button's disabled state is one render behind the click; this is not.
  const guardSave = useSubmitGuard()

  // F-142: the tour names a tab per step, so it both highlights and opens it.
  const [tourStep, setTourStep] = useState<TourStep | null>(null)
  const handleTourStep = useCallback(
    (step: TourStep | null) => {
      setTourStep(step)
      if (step?.tab) openTab(step.tab as Tab)
    },
    [openTab],
  )

  const saveProfile = async (
    patch: Record<string, unknown>,
  ): Promise<{ ok: boolean; error?: string }> => {
    // What the drafts looked like when SAVE was pressed. The response may land
    // after more typing, and a baseline taken then would call those keystrokes
    // saved -- so the snapshots are taken now, not in the callback.
    const snapshot = {
      identity: JSON.stringify(identityForSave(identity)),
      appearance: JSON.stringify(appearanceForSave(appearance)),
      sections: JSON.stringify(sections),
      banner: JSON.stringify(banner),
    }

    const outcome = await guardSave(async () => {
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
      toast('Saved', 'success')

      // Only the parts this patch actually persisted stop being dirty.
      setBaseline((current) => ({
        identity: IDENTITY_KEYS.some((key) => key in patch)
          ? snapshot.identity
          : current.identity,
        appearance: 'appearance' in patch ? snapshot.appearance : current.appearance,
        sections: 'sections' in patch ? snapshot.sections : current.sections,
        banner: 'bannerConfig' in patch ? snapshot.banner : current.banner,
      }))
      return { ok: true }
    })

    // Undefined means the guard swallowed this click: a save is already out.
    return outcome ?? { ok: false, error: 'A save is already in progress.' }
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
          {dirty && (
            <span
              className="cut-sm flex shrink-0 items-center gap-1 border border-banana-500/35 bg-banana-500/8 px-1.5 py-0.5 font-display text-[9px] tracking-[0.16em] text-banana-500"
              title="Changes on this page have not been saved"
            >
              <span aria-hidden className="h-1.5 w-1.5 bg-banana-500" />
              UNSAVED
            </span>
          )}

          <span className="flex-1" />

          <a
            href={`/${profile.handle}`}
            className="cut-sm slab flex shrink-0 items-center gap-1.5 px-2.5 py-1.5 font-display text-[10px] tracking-[0.2em] text-white/65 transition hover:text-white"
          >
            <ArrowLeft className="h-3 w-3" />
            <span className="hidden lg:inline">VIEW GIFTRO</span>
          </a>
          {/* F-012: the same sheet the visitor gets, with owner affordances
              forced off. A preview mode, not a sign-out. */}
          <button
            type="button"
            onClick={() => setVisitor(true)}
            className="cut-sm slab flex shrink-0 items-center gap-1.5 px-2.5 py-1.5 font-display text-[10px] tracking-[0.2em] text-white/65 transition hover:text-white"
          >
            <Eye className="h-3 w-3" />
            <span className="hidden lg:inline">PREVIEW</span>
          </button>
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

        <CompletenessStrip completeness={completeness} onGo={openTab} />

        <nav aria-label="Editor sections" className="mb-7 flex flex-wrap gap-1.5">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => openTab(id)}
              aria-current={tab === id ? 'page' : undefined}
              className={`cut-sm flex items-center gap-1.5 border px-3 py-1.5 font-display text-[10px] tracking-[0.18em] transition ${
                tab === id
                  ? 'border-aqua-500/45 bg-aqua-500/12 text-aqua-500'
                  : 'border-white/10 bg-black/30 text-white/55 hover:text-white/75'
              } ${
                tourStep?.tab === id
                  ? 'ring-2 ring-aqua-500 ring-offset-2 ring-offset-[#04040a]'
                  : ''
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

        <Tour onStep={handleTourStep} onDone={() => setTourStep(null)} />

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
                  avatar={{
                    url: appearance.avatarUrl,
                    seed: avatarSeed(profile),
                    handle: profile.handle,
                    onChange: (avatarUrl) =>
                      setAppearance((current) => ({ ...current, avatarUrl })),
                  }}
                />
                <SaveRow
                  saving={saving}
                  saved={saved}
                  error={error}
                  onSave={() =>
                    saveProfile({
                      ...identityForSave(identity),
                      appearance: appearanceForSave(appearance),
                      // The banner's role line and socials are derived from
                      // identity, so saving the identity saves what it just
                      // rewrote -- otherwise the banner tab would stay dirty
                      // for an edit the person never made there.
                      bannerConfig: banner,
                    })
                  }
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

        {tab === 'appearance' && (
          <section>
            <Heading>APPEARANCE</Heading>
            <div className="grid gap-7 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:items-start lg:gap-8">
              <div>
                <AppearanceForm
                  appearance={appearance}
                  onChange={setAppearance}
                  themes={themeCatalog}
                  onPurchaseTheme={purchaseTheme}
                />
                <SaveRow
                  saving={saving}
                  saved={saved}
                  error={error}
                  onSave={() => saveProfile({ appearance: appearanceForSave(appearance) })}
                />
              </div>

              {/* The real Sheet, not a mock of it: same composition, same
                  resolver, no site chrome. What you see here is the page. */}
              <div className="lg:sticky lg:top-24">
                <SheetPreview profile={profile} quests={quests} appearance={appearance} />
              </div>
            </div>

            {/* The sharing corner of the editor: attribution, redirects and the
                widget. Each panel owns its own reads; none of them can change
                the sheet, so they sit outside the appearance SAVE row. */}
            <div className="mt-8 grid gap-4 lg:grid-cols-2">
              <ReferralPanel />
              <ShareLinksPanel handle={profile.handle} />
            </div>
          </section>
        )}

        {tab === 'quests' && (
          <section>
            <Heading>QUEST LOG</Heading>
            <QuestEditor handle={profile.handle} quests={quests} onQuestsChange={setQuests} />
          </section>
        )}

        {tab === 'sections' && (
          <section>
            <Heading>SECTIONS</Heading>
            <div className="grid gap-7 lg:grid-cols-[minmax(0,32rem)_minmax(0,1fr)] lg:items-start lg:gap-8">
              <div>
                <SectionsEditor
                  sections={sections}
                  onChange={setSections}
                  errors={fieldErrors}
                />
                <SaveRow
                  saving={saving}
                  saved={saved}
                  error={error}
                  onSave={() =>
                    saveProfile({ sections: sections.length > 0 ? sections : null })
                  }
                />
              </div>
              <div className="lg:sticky lg:top-24">
                <SheetPreview
                  profile={{ ...profile, sections: sections.length > 0 ? sections : null }}
                  quests={quests}
                  appearance={appearance}
                />
              </div>
            </div>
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

      {/* F-012: a real Sheet, not a mock -- same composition, same resolver,
          with `visitor` forcing every owner affordance off. Drafts and
          unlisted quests are filtered the way the public page filters them, so
          the preview answers "what will they see", not "what do I have". */}
      {visitor && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-[#04040a]">
          <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-white/10 bg-[#05050b]/90 px-4 py-2 backdrop-blur">
            <span className="flex items-center gap-1.5 font-display text-[10px] tracking-[0.2em] text-banana-500">
              <Eye className="h-3 w-3" /> PREVIEWING AS VISITOR
            </span>
            <button
              type="button"
              onClick={() => setVisitor(false)}
              className="cut-sm border border-white/15 bg-black/40 px-3 py-1.5 font-display text-[10px] tracking-[0.2em] text-white/70 transition hover:text-white"
            >
              EXIT PREVIEW
            </button>
          </div>
          <Sheet
            profile={{
              ...profile,
              displayName: identity.displayName,
              title: identity.title || null,
              bio: identity.bio || null,
              comms: identity.comms.filter((comm) => comm.handle.trim()),
              pronouns: identity.pronouns || null,
              location: identity.location || null,
              timezone: identity.timezone || null,
              availability: identity.availability || null,
              sections: sections.length > 0 ? sections : null,
              appearance: appearanceForSave(appearance),
            }}
            quests={publicQuests(quests)}
            preview
            visitor
          />
        </div>
      )}
    </div>
  )
}

export function Editor(props: { profile: Profile; quests: Quest[]; skills: string[] }) {
  return (
    <WalletProvider>
      {/* The boundary catches a render error in any tab; the toast provider is
          what SAVE and the mint report through. Both stay inside the wallet
          provider so a failure in the wallet stack itself is not caught here
          pretending to be a page error. */}
      <ErrorBoundary label="editor">
        <ToastProvider>
          <EditorForm {...props} />
        </ToastProvider>
      </ErrorBoundary>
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

/* ── Completeness (F-013) ──────────────────────────────────────────────── */

/**
 * One bar and one action. The checklist is deliberately not shown -- a list of
 * nine things you have not done is a chore, and the roadmap asked for the
 * single next best action, which is the heaviest unfinished item.
 */
function CompletenessStrip({
  completeness,
  onGo,
}: {
  completeness: Completeness
  onGo: (tab: Tab) => void
}) {
  const next = completeness.next

  return (
    <div className="slab cut-sm mb-5 flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:gap-5">
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-display text-[10px] tracking-[0.2em] text-white/65">
            GIFTRO COMPLETENESS
          </span>
          <span className="font-data text-[11px] text-aqua-500">{completeness.percent}%</span>
        </div>
        <div
          className="mt-1.5 h-1 w-full bg-white/10"
          role="progressbar"
          aria-valuenow={completeness.percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Giftro completeness"
        >
          <div className="h-full bg-aqua-500 transition-all" style={{ width: `${completeness.percent}%` }} />
        </div>
      </div>

      {next ? (
        <button
          type="button"
          onClick={() => onGo(next.tab as Tab)}
          className="cut-sm shrink-0 border border-aqua-500/35 bg-aqua-500/8 px-3 py-1.5 text-left font-display text-[9px] tracking-[0.16em] text-aqua-500 transition hover:bg-aqua-500/15"
        >
          NEXT · {next.label.toUpperCase()} →
        </button>
      ) : (
        <span className="shrink-0 font-display text-[9px] tracking-[0.16em] text-aqua-500">
          NOTHING LEFT
        </span>
      )}
    </div>
  )
}

/* ── Appearance tab ─────────────────────────────────────────────────────── */

const ACCENT_PRESETS = [
  { name: 'Aqua', value: '#00f5d4' },
  { name: 'Sky', value: '#00bbf9' },
  { name: 'Lavender', value: '#9b5de5' },
  { name: 'Pink', value: '#f15bb5' },
  { name: 'Banana', value: '#fee440' },
  { name: 'Steel', value: '#8ea0c0' },
] as const

const LAYOUT_LABELS: Record<LayoutId, string> = {
  standard: 'STANDARD',
  compact: 'COMPACT',
  showcase: 'SHOWCASE FIRST',
}

const TYPE_LABELS: Record<TypeScale, string> = {
  compact: 'COMPACT',
  normal: 'NORMAL',
  large: 'LARGE',
}

function Legend({ children }: { children: string }) {
  return (
    <div className="mb-2 font-display text-[10px] tracking-[0.2em] text-white/55">{children}</div>
  )
}

/**
 * The four display knobs. Everything here is a closed set or a colour, so the
 * stored blob stays something a reader can fully validate: no font names, no
 * free-form CSS, no sizes beyond the three-step scale.
 */
function AppearanceForm({
  appearance,
  onChange,
  themes,
  onPurchaseTheme,
}: {
  appearance: Appearance
  onChange: (next: Appearance) => void
  themes: ThemeOption[]
  onPurchaseTheme: (theme: ThemeId) => void
}) {
  const theme = sheetTheme(appearance.theme)

  return (
    <div className="space-y-6">
      <fieldset>
        <Legend>THEME</Legend>
        <ThemePicker
          options={themes}
          value={appearance.theme}
          onChange={(next) => onChange({ ...appearance, theme: next })}
          onPurchase={onPurchaseTheme}
        />
      </fieldset>

      <Field label="ACCENT" hint="the primary hue; the theme supplies the rest">
        <ColorField
          value={appearance.accent ?? theme.accents.aqua}
          onChange={(accent) => onChange({ ...appearance, accent })}
          presets={ACCENT_PRESETS}
        />
        <button
          type="button"
          onClick={() => onChange({ ...appearance, accent: null })}
          disabled={appearance.accent === null}
          className="mt-2 font-data text-[10px] text-white/55 transition enabled:hover:text-white disabled:opacity-40"
        >
          ↺ use the theme&rsquo;s accent
        </button>
      </Field>

      <Field label="LAYOUT" hint="order and density">
        <Choice
          options={LAYOUTS.map((value) => ({ value, label: LAYOUT_LABELS[value] }))}
          value={appearance.layout}
          onChange={(layout) => onChange({ ...appearance, layout })}
          columns={3}
        />
      </Field>

      <Field label="TYPE SCALE" hint="applies to the whole sheet">
        <Choice
          options={TYPE_SCALES.map((value) => ({ value, label: TYPE_LABELS[value] }))}
          value={appearance.typography}
          onChange={(typography) => onChange({ ...appearance, typography })}
          columns={3}
        />
      </Field>
    </div>
  )
}

/** The sheet itself at editor scale, inert so the preview cannot act. */
function SheetPreview({
  profile,
  quests,
  appearance,
}: {
  profile: Profile
  quests: Quest[]
  appearance: Appearance
}) {
  return (
    <div className="cut overflow-hidden border border-white/10 bg-black/20">
      <div className="thin-scroll max-h-[72vh] overflow-y-auto">
        <div inert aria-hidden className="pointer-events-none select-none">
          <Sheet
            profile={{ ...profile, appearance: appearanceForSave(appearance) }}
            quests={quests}
            preview
          />
        </div>
      </div>
    </div>
  )
}
