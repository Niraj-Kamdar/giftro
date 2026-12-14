// Claim a handle, describe yourself, author a banner, get a giftro.
//
// Three steps rather than one long form because the handle has to be checked
// against the server and is the one thing that cannot be changed afterwards —
// it deserves its own moment. Nothing is written until the last step, so
// backing out costs nothing.
//
// The wallet is asked for at the *end*, not the door. Nothing before the last
// button writes anything, so gating the whole form behind a connect prompt only
// asked people to sign before they knew what they were signing up for.
//
// An organisation walks the same three steps and ends somewhere else: the last
// button files a request instead of creating a giftro, because "SUPERTEAM
// THAILAND" is a claim about someone else and only a person can check it. That
// also makes a taken handle a legitimate thing to ask for here — it is how an
// org reports an impersonator — where for a person it is simply unavailable.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { WalletGateLoading } from '../auth/WalletGate'
import { ArrowLeft, ArrowRight, Check, Github, Loader2, Sparkles, Wallet } from '../icons'
import { WalletProvider } from '../providers/WalletProvider'
import { useHandleCheck } from '../../hooks/useHandleCheck'
import { useWalletSession } from '../../hooks/useWalletSession'
import { Wordmark } from '../Wordmark'
import { api } from '../../lib/api/client'
import type { Profile } from '../../lib/db/profile'
import { mergeComms, type GitHubImport } from '../../lib/onboarding/github'
import { ONBOARDING_AGE_LINE } from '../../lib/moderation/policy'
import { STARTER_TEMPLATES, templateById, type PersonaId } from '../../lib/onboarding/templates'
import { starterBannerConfig, syncBannerToIdentity } from '../../lib/sheet/banner'
import type { AnimationConfig } from '../../lib/types'
import {
  HANDLE_MAX_LENGTH,
  HANDLE_MIN_LENGTH,
  HANDLE_REJECTION_MESSAGES,
  normalizeHandle,
  validateHandle,
} from '../../lib/validation/handle'
import { MAX_CONTACT_LENGTH, MAX_NOTE_LENGTH } from '../../lib/validation/orgRequest'
import { PROFILE_KINDS, type ProfileKind } from '../../lib/validation/profile'
import { BannerForm } from '../forms/BannerForm'
import { HandleSuggestions } from './HandleSuggestions'
import {
  Choice,
  Field,
  FormError,
  PrimaryButton,
  SecondaryButton,
  TextArea,
  TextInput,
} from '../forms/controls'
import { commRows, identityForSave, type IdentityDraft } from '../forms/draft'
import { IdentityForm } from '../forms/IdentityForm'
import { ErrorBoundary } from '../ui/ErrorBoundary'

const STEPS = ['HANDLE', 'IDENTITY', 'BANNER'] as const
type Step = number

type Availability = 'idle' | 'checking' | 'free' | 'taken'

/**
 * Reads the handle the unclaimed-handle page passed along. Done here rather
 * than in the Astro frontmatter because /new is prerendered — Astro.url would
 * be the build-time URL, identical for everyone.
 */
function handleFromQuery(): string {
  if (typeof window === 'undefined') return ''
  return normalizeHandle(new URLSearchParams(window.location.search).get('handle') ?? '')
}

function OnboardingForm() {
  const {
    ready,
    connected,
    signedIn,
    signingIn,
    signIn,
    connect,
    switchWallet: switchWalletSession,
  } = useWalletSession()
  const [redirecting, setRedirecting] = useState(false)
  const [step, setStep] = useState<Step>(0)

  // Arriving with a session that already owns a giftro means the wrong page:
  // one per wallet, so send them to editing it. Only at step 0 — signing in at
  // the end is part of creating, and must not throw away a filled-in form.
  useEffect(() => {
    if (!signedIn || step !== 0) return
    let cancelled = false

    void (async () => {
      const session = await api.get<{ profile: Profile | null }>('/api/auth/session')
      if (cancelled || !session.ok || !session.value.profile) return
      setRedirecting(true)
      window.location.href = `/${session.value.profile.handle}/edit`
    })()

    return () => {
      cancelled = true
    }
  }, [signedIn, step])

  const [handle, setHandle] = useState(handleFromQuery)
  const [kind, setKind] = useState<ProfileKind>('USER')

  // F-034: a gated beta wave makes a code mandatory; with no gated wave the
  // field is just an optional way to redeem one.
  const [inviteRequired, setInviteRequired] = useState(false)
  const [inviteCode, setInviteCode] = useState('')
  useEffect(() => {
    let cancelled = false
    void api.get<{ required: boolean }>('/api/invites/status').then((result) => {
      if (!cancelled && result.ok) setInviteRequired(result.value.required)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const [identity, setIdentity] = useState<IdentityDraft>({
    displayName: '',
    title: '',
    bio: '',
    joinedOn: new Date().toISOString().slice(0, 10),
    comms: commRows([]),
    skills: [],
  })

  const [banner, setBanner] = useState<AnimationConfig | null>(null)
  const [templateId, setTemplateId] = useState<PersonaId | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  // Set when the wallet connected at the last step turns out to hold a giftro
  // already — a dead end worth naming, with somewhere to go.
  const [ownedHandle, setOwnedHandle] = useState<string | null>(null)

  // Orgs only: how the admin reaches back, and the case for the listing.
  const [contact, setContact] = useState('')
  const [note, setNote] = useState('')
  const [filed, setFiled] = useState(false)

  const isOrg = kind === 'ORG'

  const check = useMemo(() => validateHandle(handle), [handle])
  const handleError = check.ok ? '' : HANDLE_REJECTION_MESSAGES[check.reason]

  const [handleCheck, overrideHandleCheck] = useHandleCheck(handle)
  const availability: Availability = handleCheck.status === 'invalid' ? 'idle' : handleCheck.status

  const goToIdentity = () => {
    setStep(1)
    // Seed the display name from the handle rather than leaving it blank —
    // most people want something very close to it.
    setIdentity((current) =>
      current.displayName ? current : { ...current, displayName: handle.toUpperCase() },
    )
  }

  // The banner's role line and socials belong to the identity, so going back a
  // step and adding a handle updates the banner instead of leaving it typing
  // out a stale list.
  const updateIdentity = (next: IdentityDraft) => {
    setIdentity(next)
    setBanner((current) => (current ? syncBannerToIdentity(current, next) : current))
  }

  // Templates fill the two fields we can honestly guess from a persona, and
  // leave the handle-derived name and the comms alone: those are the person's
  // to type. The first quest rides along with the template and is created
  // after the profile is.
  const chooseTemplate = (id: PersonaId) => {
    const next = templateId === id ? null : id
    setTemplateId(next)
    const template = templateById(next)
    if (template) {
      updateIdentity({
        ...identity,
        title: template.identity.title,
        bio: template.identity.bio,
      })
    }
  }

  // GitHub is a suggestion, not a write: it lands in the same draft the form
  // is editing, so every field it fills is still visible and editable before
  // anything is sent. The server fetched it; this only merges it.
  const applyGitHubImport = (imported: GitHubImport) => {
    updateIdentity({
      ...identity,
      displayName: imported.displayName || identity.displayName,
      bio: imported.bio ?? identity.bio,
      comms: mergeComms(identity.comms, imported.comms),
    })
  }

  const goToBanner = () => {
    setStep(2)
    // Seeded from identity, so the banner arrives already typing out the
    // handles just entered rather than asking for them a second time.
    setBanner(
      (current) =>
        current ?? starterBannerConfig(identity.displayName, identity.title, identity.comms),
    )
  }

  const submit = useCallback(async () => {
    setSubmitting(true)
    setFormError('')
    setFieldErrors({})

    const draft = {
      handle,
      kind,
      ...identityForSave(identity),
      bannerConfig: banner,
      ...(inviteCode.trim() ? { inviteCode: inviteCode.trim() } : {}),
    }

    // Same draft either way. An approved request replays it into a profile, so
    // an org fills this in once rather than again after someone says yes.
    const result = isOrg
      ? await api.post<{ handle: string }>('/api/org-request', {
          ...draft,
          contact,
          note: note.trim() || null,
        })
      : await api.post<{ handle: string }>('/api/profile', draft)

    if (result.ok) {
      if (isOrg) {
        setFiled(true)
        setSubmitting(false)
        return
      }
      // The template's first quest, through the ordinary quest API so it is a
      // normal quest from birth. Best effort: the giftro exists either way,
      // and a failed second request must not strand somebody on an error for
      // the profile they just made.
      const template = templateById(templateId)
      if (template) {
        await api.post(
          `/api/profile/${encodeURIComponent(result.value.handle)}/quests`,
          template.firstQuest,
        )
      }
      // Full navigation, not a router push: the giftro is server-rendered.
      //
      // `?mint=1` opens the mint dialog on arrival. The offer belongs on the
      // finished sheet rather than as a fourth wizard step — the sheet sitting
      // behind the dialog is the best argument for minting it, and somebody who
      // is not interested closes it and is already where they wanted to be.
      window.location.href = `/${result.value.handle}?mint=1`
      return
    }

    // One giftro per wallet. Say whose it is rather than repeating the raw
    // "this wallet already owns a profile" with nowhere to click.
    if (result.error.code === 'ALREADY_HAS_PROFILE') {
      const session = await api.get<{ profile: Profile | null }>('/api/auth/session')
      setOwnedHandle(session.ok ? (session.value.profile?.handle ?? null) : null)
      setSubmitting(false)
      return
    }

    setSubmitting(false)
    setFieldErrors(result.error.fields)

    if (result.error.code === 'HANDLE_TAKEN') {
      overrideHandleCheck(handle, false)
      setStep(0)
      setFormError('Someone claimed that handle while you were filling this in.')
      return
    }

    // A rejected field could belong to any step; say so rather than showing an
    // error next to an input the person cannot currently see.
    const identityFields = ['displayName', 'title', 'bio', 'joinedOn', 'contact', 'note']
    if (Object.keys(result.error.fields).some((field) => identityFields.includes(field))) {
      setStep(1)
    }
    setFormError(result.error.message)
  }, [
    handle,
    kind,
    identity,
    banner,
    isOrg,
    contact,
    note,
    templateId,
    inviteCode,
    overrideHandleCheck,
  ])

  // The wallet moment, and the only one: sign, then write.
  const verifyThenSubmit = useCallback(async () => {
    setSubmitting(true)
    setFormError('')
    try {
      await signIn()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not verify your wallet. Try again.')
      setSubmitting(false)
      return
    }
    await submit()
  }, [signIn, submit])

  // The way out of "this wallet already has one": drop it and open the
  // picker again, rather than leaving the dead end with only a link to the
  // giftro the person did not come here to edit.
  //
  // The provider owns the sequence now. Doing it here as sign-out-then-connect
  // read correctly and worked by luck: `connect()` short-circuits on a wallet
  // that is still connected, and after an awaited sign-out this closure held
  // the address from before it — so the picker opened only because Privy's
  // logout usually beat the click. See `switchWallet` there.
  const switchWallet = useCallback(async () => {
    setOwnedHandle(null)
    setFormError('')
    try {
      await switchWalletSession()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not disconnect that wallet.')
    }
  }, [switchWalletSession])

  // Connecting is awaitable now that the picker is ours, so the whole wallet
  // moment reads as one sequence instead of resuming in a login callback.
  const finish = useCallback(async () => {
    if (signedIn) return submit()
    // Dismissing the picker is a decision, not a failure — say nothing.
    if (!connected && !(await connect())) return
    return verifyThenSubmit()
  }, [signedIn, connected, connect, submit, verifyThenSubmit])

  // A taken handle stops a person and does not stop an org: asking for one
  // somebody else holds is exactly the report the queue exists to receive.
  const canLeaveHandle =
    check.ok &&
    (availability === 'free' || (isOrg && availability === 'taken')) &&
    (!inviteRequired || isOrg || inviteCode.trim().length > 0)
  const canLeaveIdentity =
    identity.displayName.trim().length > 0 && (!isOrg || contact.trim().length > 0)

  if (redirecting) return <WalletGateLoading />

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#04040a] text-white">
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="deco-grid absolute inset-0" />
        <div className="deco-scan absolute inset-0 opacity-40" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_25%,#04040a_92%)]" />
      </div>

      <header className="relative z-10 border-b border-white/8">
        <div className="mx-auto flex max-w-4xl items-center gap-4 px-3 py-2 sm:px-4">
          <a href="/" className="flex min-h-11 items-center">
            <Wordmark />
          </a>
          <span className="hidden h-4 w-px bg-white/15 sm:block" />
          <span className="hidden font-data text-[10px] tracking-[0.24em] text-white/55 sm:block">
            NEW GIFTRO
          </span>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-4xl px-4 py-8 md:px-6">
        <StepRail step={step} />

        <div className="mt-8">
          {step === 0 && (
            <Section
              title="CLAIM YOUR HANDLE"
              blurb="This is your giftro's address, and the one thing you can't change later."
            >
              <div className="max-w-md space-y-5">
                <Field label="HANDLE" error={handle ? handleError : ''}>
                  <div className="flex items-center gap-0">
                    <span className="cut-sm shrink-0 border border-r-0 border-white/12 bg-black/25 px-3 py-2 font-data text-[13px] text-white/55">
                      giftro.fun/
                    </span>
                    <TextInput
                      value={handle}
                      onChange={(value) => setHandle(normalizeHandle(value))}
                      placeholder="your-handle"
                      maxLength={HANDLE_MAX_LENGTH}
                      autoFocus
                    />
                  </div>
                </Field>

                <AvailabilityLine
                  handle={handle}
                  valid={check.ok}
                  availability={availability}
                  isOrg={isOrg}
                />

                {/* Offered for a taken handle and for a reserved one. A reserved
                    word is known locally, so it suggests without a round trip;
                    a taken one was just checked by the availability line. */}
                {handle &&
                  (availability === 'taken' || (!check.ok && check.reason === 'RESERVED')) && (
                    <HandleSuggestions base={handle} onPick={setHandle} />
                  )}

                <Field label="WHO IT'S FOR">
                  <Choice
                    options={PROFILE_KINDS.map((value) => ({
                      value,
                      label: value === 'USER' ? 'A PERSON' : 'AN ORGANISATION',
                    }))}
                    value={kind}
                    onChange={setKind}
                    columns={2}
                  />
                </Field>

                {/* A gated wave turns this from optional into required. The
                    server is the one that decides (a live gated wave exists),
                    so this only mirrors what /api/invites/status said. */}
                <Field
                  label="INVITE CODE"
                  hint={inviteRequired && !isOrg ? 'required for this beta' : 'optional'}
                  error={fieldErrors.inviteCode}
                >
                  <TextInput
                    value={inviteCode}
                    onChange={setInviteCode}
                    placeholder="GIFTRO-XXXXX-XXXXX-XXXXX-XXXXX"
                    maxLength={64}
                  />
                </Field>

                {formError && <FormError message={formError} />}

                <PrimaryButton onClick={goToIdentity} disabled={!canLeaveHandle}>
                  CONTINUE <ArrowRight className="h-3.5 w-3.5" />
                </PrimaryButton>
              </div>
            </Section>
          )}

          {step === 1 && (
            <Section
              title="WHO IS THIS?"
              blurb="Everything here is self-posted, and all of it is editable afterwards."
            >
              <div className="max-w-md space-y-6">
                {/* Personas are for people. An org is one organisation with
                    one voice, and "FOUNDER" as a title would be a guess about
                    who runs it. */}
                {!isOrg && <TemplatePicker selected={templateId} onSelect={chooseTemplate} />}
                <GitHubImportPanel onImported={applyGitHubImport} />
                <IdentityForm
                  draft={identity}
                  onChange={updateIdentity}
                  errors={fieldErrors}
                  kindLabel={isOrg ? 'this org' : 'you'}
                />

                {isOrg && (
                  <fieldset className="mt-6 space-y-4 border-t border-white/10 pt-6">
                    <p className="font-data text-[11px] leading-relaxed text-white/55">
                      An org listing is approved by hand. These two are for whoever reads it, and
                      never appear on the giftro.
                    </p>
                    <Field label="CONTACT" hint="how we reach you back" error={fieldErrors.contact}>
                      <TextInput
                        value={contact}
                        onChange={setContact}
                        placeholder="you@org.com, or @you on X"
                        maxLength={MAX_CONTACT_LENGTH}
                      />
                    </Field>
                    <Field label="WHY" hint="optional" error={fieldErrors.note}>
                      <TextArea
                        value={note}
                        onChange={setNote}
                        placeholder="Who you are to this org, and anything that proves it."
                        maxLength={MAX_NOTE_LENGTH}
                        rows={3}
                      />
                    </Field>
                  </fieldset>
                )}

                {formError && (
                  <div className="mt-5">
                    <FormError message={formError} />
                  </div>
                )}
                <Nav
                  onBack={() => setStep(0)}
                  onNext={goToBanner}
                  nextDisabled={!canLeaveIdentity}
                />
              </div>
            </Section>
          )}

          {step === 2 && filed && <Filed handle={handle} />}

          {step === 2 && !filed && banner && (
            <Section
              title="BUILD YOUR BANNER"
              blurb="The animation at the top of your giftro. Drop it in a README too."
            >
              <BannerForm config={banner} onChange={setBanner} />
              {ownedHandle !== null ? (
                <AlreadyOwns handle={ownedHandle} onSwitchWallet={() => void switchWallet()} />
              ) : (
                formError && (
                  <div className="mt-5">
                    <FormError message={formError} />
                  </div>
                )
              )}
              <div className="mt-8 flex flex-wrap items-center gap-2">
                <SecondaryButton onClick={() => setStep(1)} disabled={submitting}>
                  <ArrowLeft className="h-3.5 w-3.5" /> BACK
                </SecondaryButton>
                <PrimaryButton
                  onClick={() => void finish()}
                  disabled={submitting || signingIn || !ready}
                >
                  <FinishLabel
                    submitting={submitting}
                    signingIn={signingIn}
                    signedIn={signedIn}
                    connected={connected}
                    isOrg={isOrg}
                  />
                </PrimaryButton>
              </div>
              {!signedIn && (
                <p className="mt-3 font-data text-[11px] leading-relaxed text-white/55">
                  This is the only step that needs a wallet — it becomes the owner of giftro.fun/
                  {handle}, and the only thing that can edit it later.
                </p>
              )}
              <p className="mt-3 font-data text-[10px] leading-relaxed text-white/40">
                {ONBOARDING_AGE_LINE} By continuing you agree to the{' '}
                <a href="/terms" className="text-aqua-500 hover:text-white">
                  terms
                </a>{' '}
                and the{' '}
                <a href="/privacy" className="text-aqua-500 hover:text-white">
                  privacy policy
                </a>
                .
              </p>
            </Section>
          )}
        </div>
      </main>
    </div>
  )
}

export function Onboarding() {
  return (
    <WalletProvider>
      {/* A wizard is a long way to lose to one bad render; the boundary keeps
          the failure on screen and offers a retry instead of a blank page. */}
      <ErrorBoundary label="onboarding">
        <OnboardingForm />
      </ErrorBoundary>
    </WalletProvider>
  )
}

/** Persona presets. Every word lives in `STARTER_TEMPLATES`; this only draws them. */
function TemplatePicker({
  selected,
  onSelect,
}: {
  selected: PersonaId | null
  onSelect: (id: PersonaId) => void
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline gap-2 font-display text-[10px] tracking-[0.2em] text-white/55">
        START FROM A TEMPLATE
        <span className="font-data tracking-normal text-white/55">optional</span>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {STARTER_TEMPLATES.map((template) => {
          const active = selected === template.id
          return (
            <button
              key={template.id}
              type="button"
              aria-pressed={active}
              onClick={() => onSelect(template.id)}
              className={`cut-sm border px-2.5 py-2 text-left transition ${
                active
                  ? 'border-lavender-500/45 bg-lavender-500/12'
                  : 'border-white/10 bg-black/30 hover:border-white/20'
              }`}
            >
              <span
                className={`font-display text-[9px] tracking-[0.16em] ${
                  active ? 'text-lavender-500' : 'text-white/70'
                }`}
              >
                {template.label}
              </span>
              <span className="mt-1 block font-data text-[10px] leading-snug text-white/55">
                {template.blurb}
              </span>
            </button>
          )
        })}
      </div>
      <p className="mt-1.5 font-data text-[10px] leading-relaxed text-white/55">
        {selected
          ? 'Fills in your title and bio, and posts a first quest once your giftro exists.'
          : 'Or write your own below. Nothing here is a commitment.'}
      </p>
    </div>
  )
}

/**
 * Import from GitHub. The request carries a username and nothing else; the
 * name, bio and comms in the answer were fetched from GitHub by the server
 * route, never supplied by this form.
 */
function GitHubImportPanel({ onImported }: { onImported: (imported: GitHubImport) => void }) {
  const [username, setUsername] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState<string | null>(null)

  const run = async () => {
    setBusy(true)
    setError('')
    setDone(null)

    const result = await api.post<GitHubImport>('/api/import/github', { username })
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }

    setDone(result.value.username)
    onImported(result.value)
  }

  return (
    <div>
      <Field label="IMPORT FROM GITHUB" hint="optional">
        <div className="flex items-center gap-2">
          <TextInput value={username} onChange={setUsername} placeholder="octocat" maxLength={39} />
          <SecondaryButton
            onClick={() => void run()}
            disabled={busy || !username.trim()}
            className="!shrink-0 !px-3"
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Github className="h-3.5 w-3.5" />
            )}
            {busy ? 'FETCHING' : 'IMPORT'}
          </SecondaryButton>
        </div>
      </Field>
      {error && <p className="mt-1 font-data text-[10px] text-pink-500">{error}</p>}
      {done && (
        <p className="mt-1 flex items-center gap-1 font-data text-[10px] text-aqua-500">
          <Check className="h-3 w-3" /> imported {done} — edit anything below
        </p>
      )}
      <p className="mt-1.5 font-data text-[10px] leading-relaxed text-white/55">
        Fills in your name, bio and comms from github.com/{username || 'you'}. The server fetches
        it, so this form only ever sends the username.
      </p>
    </div>
  )
}

function Section({
  title,
  blurb,
  children,
}: {
  title: string
  blurb: string
  children: React.ReactNode
}) {
  return (
    <section>
      <h1 className="font-display text-2xl font-bold tracking-tight md:text-3xl">{title}</h1>
      <p className="mt-2 mb-7 text-[14px] leading-relaxed text-white/55">{blurb}</p>
      {children}
    </section>
  )
}

/** The last button, which is a wallet button until there is a session. */
function FinishLabel({
  submitting,
  signingIn,
  signedIn,
  connected,
  isOrg,
}: {
  submitting: boolean
  signingIn: boolean
  signedIn: boolean
  connected: boolean
  isOrg: boolean
}) {
  if (submitting) {
    return (
      <>
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> {isOrg ? 'SENDING' : 'FORGING'}
      </>
    )
  }
  // An embedded wallet signs itself in, so this can be busy without anybody
  // having pressed it — offering VERIFY WALLET meanwhile would be a button
  // for work already underway.
  if (signingIn) {
    return (
      <>
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> SIGNING IN
      </>
    )
  }
  // `signedIn` first: a session outlives whichever wallet layer produced it,
  // and an embedded wallet reports `connected` only once Privy has booted.
  if (!signedIn) {
    return (
      <>
        <Wallet className="h-3.5 w-3.5" /> {connected ? 'VERIFY WALLET' : 'CONNECT WALLET'}
      </>
    )
  }
  return (
    <>
      <Sparkles className="h-3.5 w-3.5" /> {isOrg ? 'REQUEST LISTING' : 'CREATE GIFTRO'}
    </>
  )
}

/** One giftro per wallet, so this is a dead end — but a navigable one. */
function AlreadyOwns({
  handle,
  onSwitchWallet,
}: {
  handle: string | null
  onSwitchWallet: () => void
}) {
  return (
    <div className="cut-sm mt-5 border border-banana-500/30 bg-banana-500/5 p-4">
      <p className="font-display text-[11px] tracking-[0.2em] text-banana-500">
        THIS WALLET ALREADY HAS ONE
      </p>
      <p className="mt-2 font-data text-[11px] leading-relaxed text-white/55">
        {handle
          ? 'It owns giftro.fun/' +
            handle +
            '. One per wallet — connect a different one, or go edit that.'
          : 'One per wallet. Connect a different one, or sign in to edit the one it owns.'}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-4">
        <button
          type="button"
          onClick={onSwitchWallet}
          className="inline-flex items-center gap-1.5 font-display text-[10px] tracking-[0.2em] text-white/70 transition hover:text-white"
        >
          <Wallet className="h-3 w-3" /> CONNECT A DIFFERENT WALLET
        </button>
        {handle && (
          <a
            href={`/${handle}/edit`}
            className="inline-flex items-center gap-1.5 font-display text-[10px] tracking-[0.2em] text-white/70 transition hover:text-white"
          >
            EDIT IT <ArrowRight className="h-3 w-3" />
          </a>
        )}
      </div>
    </div>
  )
}

/**
 * The end of the org path. Nothing to link to yet — the giftro does not exist
 * until someone approves it — so this says what happens next instead of
 * pretending there is somewhere to go.
 */
function Filed({ handle }: { handle: string }) {
  return (
    <Section
      title="REQUEST FILED"
      blurb="Everything you just wrote is saved with it, so an approved listing arrives finished."
    >
      <div className="cut-sm max-w-md border border-aqua-500/30 bg-aqua-500/5 p-4">
        <p className="flex items-center gap-2 font-display text-[11px] tracking-[0.2em] text-aqua-500">
          <Check className="h-3.5 w-3.5" /> giftro.fun/{handle}
        </p>
        <p className="mt-3 font-data text-[11px] leading-relaxed text-white/55">
          A person reads this by hand and gets back to you on the contact you left. If the handle is
          already someone else's, that is part of what gets looked at.
        </p>
      </div>

      <div className="mt-8">
        <SecondaryButton onClick={() => (window.location.href = '/')}>
          <ArrowLeft className="h-3.5 w-3.5" /> BACK TO GIFTRO
        </SecondaryButton>
      </div>
    </Section>
  )
}

function StepRail({ step }: { step: Step }) {
  return (
    <ol className="flex items-center gap-2">
      {STEPS.map((label, index) => {
        const done = index < step
        const active = index === step
        return (
          <li key={label} className="flex items-center gap-2">
            <span
              className={`cut-sm flex items-center gap-1.5 border px-2.5 py-1 font-display text-[9px] tracking-[0.18em] transition ${
                active
                  ? 'border-aqua-500/45 bg-aqua-500/12 text-aqua-500'
                  : done
                    ? 'border-white/12 bg-black/30 text-white/50'
                    : 'border-white/8 bg-black/20 text-white/55'
              }`}
            >
              {done ? <Check className="h-2.5 w-2.5" /> : <span>{index + 1}</span>}
              {label}
            </span>
            {index < STEPS.length - 1 && <span className="h-px w-4 bg-white/12" />}
          </li>
        )
      })}
    </ol>
  )
}

function AvailabilityLine({
  handle,
  valid,
  availability,
  isOrg,
}: {
  handle: string
  valid: boolean
  availability: Availability
  isOrg: boolean
}) {
  if (!handle || !valid) {
    return (
      <p className="font-data text-[11px] text-white/55">
        {HANDLE_MIN_LENGTH}–{HANDLE_MAX_LENGTH} characters, letters numbers and hyphens.
      </p>
    )
  }

  if (availability === 'checking') {
    return (
      <p className="flex items-center gap-1.5 font-data text-[11px] text-white/55">
        <Loader2 className="h-3 w-3 animate-spin" /> checking…
      </p>
    )
  }

  if (availability === 'taken') {
    return isOrg ? (
      <p className="font-data text-[11px] leading-relaxed text-banana-500">
        giftro.fun/{handle} is claimed by someone already. Ask for it anyway if it is your org's
        name — that is a report, and a person reads every one.
      </p>
    ) : (
      <p className="font-data text-[11px] text-pink-500">giftro.fun/{handle} is already taken.</p>
    )
  }

  if (availability === 'free') {
    return (
      <p className="flex items-center gap-1.5 font-data text-[11px] text-aqua-500">
        <Check className="h-3 w-3" />{' '}
        {isOrg ? `giftro.fun/${handle} is free to ask for.` : `giftro.fun/${handle} is yours.`}
      </p>
    )
  }

  return null
}

function Nav({
  onBack,
  onNext,
  nextDisabled,
}: {
  onBack: () => void
  onNext: () => void
  nextDisabled?: boolean
}) {
  return (
    <div className="mt-8 flex flex-wrap items-center gap-2">
      <SecondaryButton onClick={onBack}>
        <ArrowLeft className="h-3.5 w-3.5" /> BACK
      </SecondaryButton>
      <PrimaryButton onClick={onNext} disabled={nextDisabled}>
        CONTINUE <ArrowRight className="h-3.5 w-3.5" />
      </PrimaryButton>
    </div>
  )
}
