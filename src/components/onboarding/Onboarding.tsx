// Claim a handle, describe yourself, author a banner, get a sheet.
//
// Three steps rather than one long form because the handle has to be checked
// against the server and is the one thing that cannot be changed afterwards —
// it deserves its own moment. Nothing is written until the last step, so
// backing out costs nothing.
//
// An organisation walks the same three steps and ends somewhere else: the last
// button files a request instead of creating a sheet, because "SUPERTEAM
// THAILAND" is a claim about someone else and only a person can check it. That
// also makes a taken handle a legitimate thing to ask for here — it is how an
// org reports an impersonator — where for a person it is simply unavailable.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { WalletGateConnect, WalletGateLoading, WalletGateSignIn } from '../auth/WalletGate'
import { ArrowLeft, ArrowRight, Check, Loader2, Sparkles } from '../icons'
import { WalletProvider } from '../providers/WalletProvider'
import { useWalletSession } from '../../hooks/useWalletSession'
import { Wordmark } from '../Wordmark'
import { api } from '../../lib/api/client'
import type { Profile } from '../../lib/db/profile'
import { starterBannerConfig, syncBannerToIdentity } from '../../lib/sheet/banner'
import type { AnimationConfig } from '../../lib/types'
import {
  HANDLE_MAX_LENGTH,
  HANDLE_MIN_LENGTH,
  normalizeHandle,
  validateHandle,
} from '../../lib/validation/handle'
import { MAX_CONTACT_LENGTH, MAX_NOTE_LENGTH } from '../../lib/validation/orgRequest'
import { PROFILE_KINDS, type ProfileKind } from '../../lib/validation/profile'
import { BannerForm } from '../forms/BannerForm'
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

const STEPS = ['HANDLE', 'IDENTITY', 'BANNER'] as const
type Step = number

const HANDLE_REASONS: Record<string, string> = {
  TOO_SHORT: `At least ${HANDLE_MIN_LENGTH} characters.`,
  TOO_LONG: `At most ${HANDLE_MAX_LENGTH} characters.`,
  CHARSET: 'Letters, numbers and hyphens only.',
  EDGE_HYPHEN: "Can't start or end with a hyphen.",
  RESERVED: 'That one is reserved.',
}

type Availability = 'idle' | 'checking' | 'free' | 'taken'

/**
 * Reads the handle the unclaimed-sheet page passed along. Done here rather
 * than in the Astro frontmatter because /new is prerendered — Astro.url would
 * be the build-time URL, identical for everyone.
 */
function handleFromQuery(): string {
  if (typeof window === 'undefined') return ''
  return normalizeHandle(new URLSearchParams(window.location.search).get('handle') ?? '')
}

function OnboardingForm() {
  const { ready, connected, signedIn, connect, signIn } = useWalletSession()
  // Reached directly (the footer's "NEW SHEET" link skips ClaimBar's own
  // connect-then-route check), so a wallet that already owns a profile is
  // routed to editing it rather than being let in to fail a second POST.
  const [redirecting, setRedirecting] = useState(false)

  useEffect(() => {
    if (!signedIn) return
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
  }, [signedIn])

  const [step, setStep] = useState<Step>(0)
  const [handle, setHandle] = useState(handleFromQuery)
  const [kind, setKind] = useState<ProfileKind>('USER')
  // Answers keyed by the handle they were asked about, so a slow reply can
  // never land on a newer handle and so going back to a handle you already
  // checked does not re-ask.
  const [checked, setChecked] = useState<Record<string, 'free' | 'taken'>>({})

  const [identity, setIdentity] = useState<IdentityDraft>({
    displayName: '',
    title: '',
    bio: '',
    joinedOn: new Date().toISOString().slice(0, 10),
    comms: commRows([]),
  })

  const [banner, setBanner] = useState<AnimationConfig | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})

  // Orgs only: how the admin reaches back, and the case for the listing.
  const [contact, setContact] = useState('')
  const [note, setNote] = useState('')
  const [filed, setFiled] = useState(false)

  const isOrg = kind === 'ORG'

  const check = useMemo(() => validateHandle(handle), [handle])
  const handleError = check.ok ? '' : (HANDLE_REASONS[check.reason] ?? 'Not a usable handle.')

  // Whether a handle is free is a server fact, so it is asked rather than
  // guessed. Debounced; the answer is only ever written from the async
  // callback, and reading it back out is a plain lookup.
  useEffect(() => {
    if (!check.ok || checked[check.handle]) return

    const asked = check.handle
    let cancelled = false

    const timer = setTimeout(async () => {
      const result = await api.get(`/api/profile/${encodeURIComponent(asked)}`)
      if (cancelled) return
      setChecked((current) => ({ ...current, [asked]: result.ok ? 'taken' : 'free' }))
    }, 350)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [check, checked])

  const availability: Availability = !check.ok
    ? 'idle'
    : (checked[check.handle] ?? 'checking')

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

    const draft = { handle, kind, ...identityForSave(identity), bannerConfig: banner }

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
      // Full navigation, not a router push: the sheet is server-rendered.
      window.location.href = `/${result.value.handle}`
      return
    }

    setSubmitting(false)
    setFieldErrors(result.error.fields)

    if (result.error.code === 'HANDLE_TAKEN') {
      setChecked((current) => ({ ...current, [handle]: 'taken' }))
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
  }, [handle, kind, identity, banner, isOrg, contact, note])

  // A taken handle stops a person and does not stop an org: asking for one
  // somebody else holds is exactly the report the queue exists to receive.
  const canLeaveHandle =
    check.ok && (availability === 'free' || (isOrg && availability === 'taken'))
  const canLeaveIdentity =
    identity.displayName.trim().length > 0 && (!isOrg || contact.trim().length > 0)

  if (!ready || redirecting) return <WalletGateLoading />
  if (!connected) {
    return (
      <WalletGateConnect
        message="Connect a wallet to claim a handle. It becomes the identity your sheet edits belong to."
        onConnect={connect}
      />
    )
  }
  if (!signedIn) {
    return (
      <WalletGateSignIn
        message="Verify the wallet you just connected — claiming a handle needs to know it's really you."
        onSignIn={signIn}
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

      <header className="relative z-10 border-b border-white/8">
        <div className="mx-auto flex max-w-4xl items-center gap-4 px-4 py-3">
          <a href="/">
            <Wordmark />
          </a>
          <span className="hidden h-4 w-px bg-white/15 sm:block" />
          <span className="hidden font-data text-[10px] tracking-[0.24em] text-white/40 sm:block">
            NEW SHEET
          </span>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-4xl px-4 py-8 md:px-6">
        <StepRail step={step} />

        <div className="mt-8">
          {step === 0 && (
            <Section
              title="CLAIM YOUR HANDLE"
              blurb="This is your sheet's address, and the one thing you can't change later."
            >
              <div className="max-w-md space-y-5">
                <Field label="HANDLE" error={handle ? handleError : ''}>
                  <div className="flex items-center gap-0">
                    <span className="cut-sm shrink-0 border border-r-0 border-white/12 bg-black/25 px-3 py-2 font-data text-[13px] text-white/35">
                      giftro.dev/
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

                <Field label="SHEET KIND">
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
              <div className="max-w-md">
                <IdentityForm
                  draft={identity}
                  onChange={updateIdentity}
                  errors={fieldErrors}
                  kindLabel={isOrg ? 'this org' : 'you'}
                />

                {isOrg && (
                  <fieldset className="mt-6 space-y-4 border-t border-white/10 pt-6">
                    <p className="font-data text-[11px] leading-relaxed text-white/45">
                      An org listing is approved by hand. These two are for
                      whoever reads it, and never appear on the sheet.
                    </p>
                    <Field
                      label="CONTACT"
                      hint="how we reach you back"
                      error={fieldErrors.contact}
                    >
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
              blurb="The animation at the top of your sheet. Drop it in a README too."
            >
              <BannerForm config={banner} onChange={setBanner} />
              {formError && (
                <div className="mt-5">
                  <FormError message={formError} />
                </div>
              )}
              <div className="mt-8 flex flex-wrap items-center gap-2">
                <SecondaryButton onClick={() => setStep(1)} disabled={submitting}>
                  <ArrowLeft className="h-3.5 w-3.5" /> BACK
                </SecondaryButton>
                <PrimaryButton onClick={submit} disabled={submitting}>
                  {submitting ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />{' '}
                      {isOrg ? 'SENDING' : 'FORGING'}
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />{' '}
                      {isOrg ? 'REQUEST LISTING' : 'CREATE SHEET'}
                    </>
                  )}
                </PrimaryButton>
              </div>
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
      <OnboardingForm />
    </WalletProvider>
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

/**
 * The end of the org path. Nothing to link to yet — the sheet does not exist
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
          <Check className="h-3.5 w-3.5" /> giftro.dev/{handle}
        </p>
        <p className="mt-3 font-data text-[11px] leading-relaxed text-white/55">
          A person reads this by hand and gets back to you on the contact you
          left. If the handle is already someone else's, that is part of what
          gets looked at.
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
                    : 'border-white/8 bg-black/20 text-white/25'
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
      <p className="font-data text-[11px] text-white/30">
        {HANDLE_MIN_LENGTH}–{HANDLE_MAX_LENGTH} characters, letters numbers and hyphens.
      </p>
    )
  }

  if (availability === 'checking') {
    return (
      <p className="flex items-center gap-1.5 font-data text-[11px] text-white/40">
        <Loader2 className="h-3 w-3 animate-spin" /> checking…
      </p>
    )
  }

  if (availability === 'taken') {
    return isOrg ? (
      <p className="font-data text-[11px] leading-relaxed text-banana-500">
        giftro.dev/{handle} is claimed by someone already. Ask for it anyway if it
        is your org's name — that is a report, and a person reads every one.
      </p>
    ) : (
      <p className="font-data text-[11px] text-pink-500">
        giftro.dev/{handle} is already taken.
      </p>
    )
  }

  if (availability === 'free') {
    return (
      <p className="flex items-center gap-1.5 font-data text-[11px] text-aqua-500">
        <Check className="h-3 w-3" />{' '}
        {isOrg ? `giftro.dev/${handle} is free to ask for.` : `giftro.dev/${handle} is yours.`}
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
