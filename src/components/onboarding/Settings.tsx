// The account surface behind /settings: who you are, the wallet that signs you
// in, the optional contact email, the checklist, and the way out.
//
// Rendered as a client island from a server-gated page (see
// pages/settings.astro) rather than mounting `WalletProvider` itself: reading
// and writing settings needs only the session cookie, and statically importing
// the wallet stack here is the 2.9 MB mistake /app already made once. The
// header's `AccountControl` mounts the wallet lazily if somebody actually
// clicks it.
//
// The gate that counts is on the API: `PATCH /api/account/email` resolves the
// profile from the session wallet, and `DELETE /api/profile/:handle` runs
// `requireProfileOwner`. This page only ever renders the profile the cookie
// already owns.

import { useEffect, useState } from 'react'
import { AccountControl } from '../account/AccountControl'
import {
  ArrowLeft,
  ArrowUpRight,
  Bell,
  Check,
  Copy,
  Download,
  Github,
  IdCard,
  Loader2,
  LogOut,
  Mail,
  Pencil,
  Plus,
  Save,
  Share2,
  Sparkles,
  Terminal,
  Trash2,
  User,
  Wallet,
  X,
  Zap,
} from '../icons'
import { Avatar } from '../sheet/avatar'
import { Wordmark } from '../Wordmark'
import { Field, FormError, PrimaryButton, SecondaryButton, TextInput } from '../forms/controls'
import { NotificationPreferences } from '../notifications/NotificationPreferences'
import { PaymentDialog } from '../vouch/PaymentDialog'
import type { PaymentQuoteView, PaymentTarget } from '../vouch/types'
import { api } from '../../lib/api/client'
import type { Profile } from '../../lib/db/profile'
import { clearSession } from '../../hooks/useSession'
import {
  checklistProgress,
  deriveChecklist,
  markShared,
  readChecklist,
  type ChecklistStored,
} from '../../lib/onboarding/checklist'
import { avatarSeed, formatMonth } from '../../lib/sheet/view'
import type { AuraAccountView, AuraRefreshError, AuraState } from '../../lib/aura/accounts'

/** One phrasing per refresh outcome, shared by every account row. */
const AURA_ERROR_TEXT: Record<AuraRefreshError['reason'], string> = {
  INVALID_USERNAME: 'That is not a GitHub username.',
  NOT_FOUND: 'GitHub has no such user.',
  RATE_LIMITED: 'GitHub is rate-limiting requests.',
  UNAVAILABLE: 'GitHub did not answer. Try again.',
  BIO_MISMATCH: 'The token is not in your GitHub bio yet.',
  ALREADY_LINKED: 'That GitHub account is already linked to another giftro.',
  UNSUPPORTED: 'That provider is not supported yet.',
}

function auraErrorText(error: AuraRefreshError): string {
  const base = AURA_ERROR_TEXT[error.reason]
  if (error.reason === 'RATE_LIMITED' && error.retryAfterSeconds !== undefined) {
    const minutes = Math.max(1, Math.ceil(error.retryAfterSeconds / 60))
    return `${base} Try again in ${minutes} min.`
  }
  return base
}

export function Settings({
  profile,
  address,
  snsName = null,
  initialEmail,
  questCount,
}: {
  profile: Profile
  address: string
  /** The signing wallet's SNS name, resolved server-side; null when it has none. */
  snsName?: string | null
  initialEmail: string | null
  questCount: number
}) {
  // localStorage can throw on access alone when storage is blocked, not just
  // on read/write, so even reaching for it is guarded.
  const storage = (() => {
    try {
      return typeof window === 'undefined' ? null : window.localStorage
    } catch {
      return null
    }
  })()

  const [email, setEmail] = useState(initialEmail ?? '')
  const [savedEmail, setSavedEmail] = useState(initialEmail)
  const [emailSaving, setEmailSaving] = useState(false)
  const [emailSaved, setEmailSaved] = useState(false)
  const [emailError, setEmailError] = useState('')
  const [emailFields, setEmailFields] = useState<Record<string, string>>({})

  const [confirm, setConfirm] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')

  const [copied, setCopied] = useState<string | null>(null)
  const [stored, setStored] = useState<ChecklistStored>(() => readChecklist(storage))

  // Aura links load from the API rather than arriving as a prop: this page is
  // already behind the session gate, and the endpoint is the same one every
  // other surface reads, so there is one source of truth for the state.
  const [aura, setAura] = useState<AuraState | null>(null)
  const [github, setGithub] = useState('')
  const [auraBusy, setAuraBusy] = useState<'load' | 'link' | 'refresh' | 'unlink' | null>('load')
  const [auraError, setAuraError] = useState('')
  const [auraFields, setAuraFields] = useState<Record<string, string>>({})

  useEffect(() => {
    let cancelled = false
    void api.get<AuraState>('/api/aura/accounts').then((result) => {
      if (cancelled) return
      setAuraBusy(null)
      if (result.ok) setAura(result.value)
      else setAuraError(result.error.message)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const copy = (what: string, value: string) => {
    void navigator.clipboard.writeText(value).then(
      () => {
        setCopied(what)
        window.setTimeout(() => setCopied(null), 1600)
      },
      // No clipboard (an insecure context, a denied permission): the link is
      // still visible on the page, so failing silently is better than an
      // unhandled rejection.
      () => {},
    )
  }

  const linkGitHub = async () => {
    setAuraBusy('link')
    setAuraError('')
    setAuraFields({})

    const result = await api.post<AuraState>('/api/aura/link', {
      provider: 'GITHUB',
      username: github,
    })
    setAuraBusy(null)

    if (!result.ok) {
      setAuraError(result.error.message)
      setAuraFields(result.error.fields)
      return
    }

    setAura(result.value)
    setGithub('')
  }

  const refreshAura = async () => {
    setAuraBusy('refresh')
    setAuraError('')

    const result = await api.post<AuraState>('/api/aura/refresh', undefined)
    setAuraBusy(null)

    if (!result.ok) {
      setAuraError(result.error.message)
      return
    }

    setAura(result.value)
  }

  const unlinkAccount = async (provider: string) => {
    setAuraBusy('unlink')
    setAuraError('')

    const result = await api.delete<AuraState>(`/api/aura/link/${provider}`)
    setAuraBusy(null)

    if (!result.ok) {
      setAuraError(result.error.message)
      return
    }

    setAura(result.value)
  }

  const saveEmail = async (next: string | null) => {
    setEmailSaving(true)
    setEmailError('')
    setEmailFields({})

    const result = await api.patch<{ email: string | null }>('/api/account/email', { email: next })
    setEmailSaving(false)

    if (!result.ok) {
      setEmailError(result.error.message)
      setEmailFields(result.error.fields)
      return
    }

    setSavedEmail(result.value.email)
    setEmail(result.value.email ?? '')
    setEmailSaved(true)
    window.setTimeout(() => setEmailSaved(false), 2000)
  }

  const signOut = async () => {
    await api.post('/api/auth/logout', undefined)
    clearSession()
    window.location.href = '/'
  }

  const deleteAccount = async () => {
    setDeleting(true)
    setDeleteError('')

    const result = await api.delete(`/api/profile/${encodeURIComponent(profile.handle)}`, {
      confirmHandle: profile.handle,
    })
    if (!result.ok) {
      setDeleting(false)
      setDeleteError(result.error.message)
      return
    }

    // The session names a wallet that no longer owns anything; drop it rather
    // than leaving a signed-in shell for a profile that is gone.
    await api.post('/api/auth/logout', undefined)
    clearSession()
    window.location.href = '/'
  }

  // Fetched, not linked: the export is owner-only and carries an email, so it
  // must go through the session cookie rather than a public URL a browser
  // could open on its own.
  const exportAccount = async () => {
    setExporting(true)
    setExportError('')

    const result = await api.get<Record<string, unknown>>('/api/account/export')
    setExporting(false)
    if (!result.ok) {
      setExportError(result.error.message)
      return
    }

    const blob = new Blob([JSON.stringify(result.value, null, 2)], {
      type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `giftro-${profile.handle}.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  const items = deriveChecklist(
    {
      handle: profile.handle,
      identity: Boolean(profile.title?.trim() || profile.bio?.trim()),
      comms: profile.comms.length > 0,
      quests: questCount,
    },
    stored,
  )
  const progress = checklistProgress(items)
  const canDelete = confirm.trim().toLowerCase() === profile.handle

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#04040a] text-white">
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="deco-grid absolute inset-0" />
        <div className="deco-scan absolute inset-0 opacity-40" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_25%,#04040a_92%)]" />
      </div>

      <header className="sticky top-0 z-30 border-b border-white/8 bg-[#05050b]/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center gap-2 px-3 py-2 sm:gap-3 sm:px-4">
          <a href="/" className="flex min-h-11 shrink-0 items-center">
            <Wordmark />
          </a>
          <span className="hidden h-4 w-px shrink-0 bg-white/15 md:block" />
          <span className="hidden shrink-0 font-data text-[10px] tracking-[0.24em] text-white/55 md:block">
            ACCOUNT
          </span>
          <span className="flex-1" />
          <a
            href={`/${profile.handle}`}
            className="cut-sm slab flex shrink-0 items-center gap-1.5 px-2.5 py-1.5 font-display text-[10px] tracking-[0.2em] text-white/65 transition hover:text-white"
          >
            <ArrowUpRight className="h-3 w-3" />
            <span className="hidden sm:inline">VIEW GIFTRO</span>
          </a>
          <AccountControl />
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-4xl px-4 py-7 md:px-6">
        <h1 className="font-display text-xl font-bold tracking-tight md:text-2xl">
          ACCOUNT SETTINGS
        </h1>
        <p className="mt-2 font-data text-[11px] leading-relaxed text-white/55">
          The wallet that signs you in, the email we can reach you on, and the way out.
        </p>

        <div className="mt-7 grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
          <div className="space-y-5">
            <Section title="IDENTITY" icon={<User className="h-3 w-3" />}>
              <div className="flex items-center gap-3">
                <Avatar
                  seed={avatarSeed(profile)}
                  level={0}
                  pct={0}
                  size="h-14 w-14"
                  label={null}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-display text-[15px] leading-tight font-bold">
                    {profile.displayName}
                  </div>
                  <div className="truncate font-data text-[11px] text-white/55">
                    giftro.fun/{profile.handle} · {profile.kind}
                  </div>
                  <div className="font-data text-[10px] text-white/55">
                    on giftro since {formatMonth(profile.joinedOn) ?? profile.joinedOn}
                  </div>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <a href={`/${profile.handle}`}>
                  <SecondaryButton>
                    <ArrowUpRight className="h-3.5 w-3.5" /> VIEW
                  </SecondaryButton>
                </a>
                <a href={`/${profile.handle}/edit`}>
                  <PrimaryButton>
                    <Pencil className="h-3.5 w-3.5" /> EDIT GIFTRO
                  </PrimaryButton>
                </a>
              </div>
            </Section>

            <Section
              title="WALLET"
              icon={<Wallet className="h-3 w-3" />}
              blurb="Your primary wallet is your sign-in. Linked wallets can edit and delete your giftro too, and any of them can become primary."
            >
              <button
                type="button"
                onClick={() => copy('wallet', address)}
                className="cut-sm flex w-full items-start gap-2 border border-white/10 bg-black/30 px-3 py-2.5 text-left transition hover:border-white/25"
              >
                <Wallet className="mt-0.5 h-3.5 w-3.5 shrink-0 text-white/55" />
                <span className="min-w-0 flex-1 break-all font-data text-[11px] leading-relaxed text-white/70">
                  {address}
                </span>
                {copied === 'wallet' ? (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-aqua-500" />
                ) : (
                  <Copy className="mt-0.5 h-3.5 w-3.5 shrink-0 text-white/55" />
                )}
              </button>
              {snsName && (
                <p className="mt-1.5 flex items-center gap-1.5 font-data text-[10px] text-aqua-500">
                  <span className="text-white/45">SNS</span> {snsName}
                </p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => void signOut()}
                  className="inline-flex min-h-11 items-center gap-1.5 font-display text-[10px] tracking-[0.2em] text-white/60 transition hover:text-pink-500"
                >
                  <LogOut className="h-3 w-3" /> SIGN OUT
                </button>
                <span className="font-data text-[10px] text-white/55">
                  One session per browser; it expires after 30 days.
                </span>
              </div>
              <LinkedWallets address={address} />
            </Section>

            <Section
              title="HANDLE"
              icon={<IdCard className="h-3 w-3" />}
              blurb="Your address is giftro.fun/<handle>. Renaming keeps the old one redirecting here, and it stays unclaimable by anybody else. Two renames a month."
            >
              <HandleRename current={profile.handle} />
            </Section>

            <Section
              title="SESSIONS"
              icon={<Bell className="h-3 w-3" />}
              blurb="Every browser signed in to this wallet. Revoking the others re-issues this one, so you stay here."
            >
              <Sessions />
            </Section>

            <Section
              title="EMAIL"
              icon={<Mail className="h-3 w-3" />}
              blurb="Optional. For notifications and recovery if you lose the wallet. It never appears on your giftro, in search, or in the public API."
            >
              <Field label="CONTACT EMAIL" hint={savedEmail ? 'saved' : 'not set'} error={emailFields.email}>
                <TextInput
                  value={email}
                  onChange={setEmail}
                  placeholder="you@you.dev"
                  maxLength={254}
                />
              </Field>
              {emailError && (
                <div className="mt-3">
                  <FormError message={emailError} />
                </div>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <PrimaryButton
                  onClick={() => void saveEmail(email.trim() || null)}
                  disabled={emailSaving || !email.trim()}
                >
                  {emailSaving ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> SAVING
                    </>
                  ) : (
                    <>
                      <Save className="h-3.5 w-3.5" /> SAVE
                    </>
                  )}
                </PrimaryButton>
                {savedEmail && (
                  <SecondaryButton
                    onClick={() => void saveEmail(null)}
                    disabled={emailSaving}
                  >
                    <Trash2 className="h-3.5 w-3.5" /> REMOVE
                  </SecondaryButton>
                )}
                {emailSaved && (
                  <span className="flex items-center gap-1.5 font-data text-[11px] text-aqua-500">
                    <Check className="h-3.5 w-3.5" /> saved
                  </span>
                )}
              </div>
              <NotificationPreferences emailAddressSet={Boolean(savedEmail)} />
              {savedEmail && <RecoveryRequest email={savedEmail} />}
            </Section>

            <Section
              title="AURA"
              icon={<Sparkles className="h-3 w-3" />}
              blurb="Aura is derived, never stored: the sum of your quests, the badges orgs issue you, and what a linked GitHub account proves. Linking is proven by a token in your bio and refreshed only when you ask."
            >
              <div className="flex items-center justify-between gap-3 border-b border-white/8 pb-3">
                <span className="font-display text-[10px] tracking-[0.18em] text-white/80">
                  BASE AURA
                </span>
                <span className="font-data text-xl text-lavender-500">
                  {(aura?.baseAura ?? 0).toLocaleString()}
                </span>
              </div>

              <div className="mt-3 space-y-2">
                {aura === null ? (
                  <div className="flex items-center gap-2 font-data text-[10px] text-white/55">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> loading linked accounts
                  </div>
                ) : aura.accounts.length === 0 ? (
                  <p className="font-data text-[10px] leading-relaxed text-white/55">
                    No accounts linked yet. GitHub is the only one that can be verified
                    today.
                  </p>
                ) : (
                  aura.accounts.map((account) => (
                    <AuraAccountRow
                      key={account.provider}
                      account={account}
                      busy={auraBusy !== null}
                      copied={copied}
                      onCopy={copy}
                      onRefresh={() => void refreshAura()}
                      onUnlink={() => void unlinkAccount(account.provider)}
                    />
                  ))
                )}
              </div>

              {aura?.errors.map((error, index) => (
                <p
                  key={`${error.provider}-${error.reason}-${index}`}
                  className="mt-2 font-data text-[10px] text-banana-500"
                >
                  {error.provider}: {auraErrorText(error)}
                </p>
              ))}

              <div className="mt-4 border-t border-white/8 pt-4">
                <Field label="LINK GITHUB" hint="username only" error={auraFields.username}>
                  <TextInput
                    value={github}
                    onChange={setGithub}
                    placeholder="octocat"
                    maxLength={64}
                  />
                </Field>
                {auraError && (
                  <div className="mt-3">
                    <FormError message={auraError} />
                  </div>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <PrimaryButton
                    onClick={() => void linkGitHub()}
                    disabled={auraBusy !== null || !github.trim()}
                  >
                    {auraBusy === 'link' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Github className="h-3.5 w-3.5" />
                    )}
                    {auraBusy === 'link' ? 'LINKING' : 'LINK'}
                  </PrimaryButton>
                  <span className="font-data text-[10px] text-white/55">
                    X linking is not available yet.
                  </span>
                </div>
              </div>

              <a
                href="/methodology"
                className="mt-4 inline-flex items-center gap-1.5 font-data text-[10px] text-white/55 transition hover:text-white/80"
              >
                HOW AURA IS COUNTED <ArrowUpRight className="h-3 w-3" />
              </a>
            </Section>

            <DeveloperSection />

            {profile.kind === 'ORG' && <SubscriptionSection />}

            <Section
              title="DANGER ZONE"
              tone="danger"
              icon={<Trash2 className="h-3 w-3" />}
              blurb="Deleting your giftro removes the profile, its quests and the saved email, and releases the handle. The wallet stays yours; you can claim another handle later."
            >
              <div className="mb-5 border-b border-white/8 pb-5">
                <p className="font-data text-[10px] leading-relaxed text-white/55">
                  Take a copy first: profile, quests, badges, linked accounts and your
                  email as one JSON file.
                </p>
                <div className="mt-2">
                  <SecondaryButton onClick={() => void exportAccount()} disabled={exporting}>
                    {exporting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    {exporting ? 'EXPORTING' : 'EXPORT MY DATA'}
                  </SecondaryButton>
                </div>
                {exportError && (
                  <div className="mt-3">
                    <FormError message={exportError} />
                  </div>
                )}
              </div>

              <Field label={`TYPE ${profile.handle.toUpperCase()} TO CONFIRM`}>
                <TextInput value={confirm} onChange={setConfirm} placeholder={profile.handle} />
              </Field>
              {deleteError && (
                <div className="mt-3">
                  <FormError message={deleteError} />
                </div>
              )}
              <button
                type="button"
                disabled={!canDelete || deleting}
                onClick={() => void deleteAccount()}
                className="cut-sm mt-3 flex items-center gap-2 border border-pink-500/40 bg-pink-500/8 px-4 py-2.5 font-display text-[11px] tracking-[0.2em] text-pink-500 transition enabled:hover:bg-pink-500/15 disabled:cursor-not-allowed disabled:opacity-35"
              >
                {deleting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                {deleting ? 'DELETING' : 'DELETE MY GIFTRO'}
              </button>
            </Section>
          </div>

          <aside className="lg:sticky lg:top-24">
            <div className="cut-lg border border-white/10 bg-black/25 p-4">
              <div className="flex items-baseline gap-2">
                <h2 className="font-display text-[11px] tracking-[0.2em] text-white/80">
                  GETTING STARTED
                </h2>
                <span className="flex-1" />
                <span className="font-data text-[10px] text-white/55">
                  {progress.done}/{progress.total}
                </span>
              </div>
              <div className="mt-3 h-1 w-full bg-white/10">
                <div
                  className="h-full bg-gradient-to-r from-aqua-500 to-lavender-500 transition-all"
                  style={{ width: `${(progress.done / progress.total) * 100}%` }}
                />
              </div>
              <ul className="mt-4 space-y-3">
                {items.map((item) => (
                  <li key={item.id} className="flex items-start gap-2">
                    <span
                      className={`cut-sm mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center border ${
                        item.done
                          ? 'border-aqua-500/40 bg-aqua-500/12 text-aqua-500'
                          : 'border-white/12 bg-black/30 text-white/55'
                      }`}
                    >
                      {item.done ? (
                        <Check className="h-3 w-3" />
                      ) : (
                        <span className="h-1.5 w-1.5 rounded-full bg-white/25" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      {item.href ? (
                        <a
                          href={item.href}
                          className={`font-display text-[10px] tracking-[0.16em] transition hover:text-white ${
                            item.done ? 'text-white/55' : 'text-white/80'
                          }`}
                        >
                          {item.label}
                        </a>
                      ) : (
                        <span className="font-display text-[10px] tracking-[0.16em] text-white/80">
                          {item.label}
                        </span>
                      )}
                      <span className="block font-data text-[10px] leading-relaxed text-white/55">
                        {item.hint}
                      </span>
                    </span>
                    {item.id === 'share' && !item.done && (
                      <button
                        type="button"
                        onClick={() => {
                          copy('sheet', `${window.location.origin}/${profile.handle}`)
                          setStored(markShared(storage))
                        }}
                        className="cut-sm flex shrink-0 items-center gap-1 border border-white/10 bg-black/30 px-2 py-1 font-display text-[9px] tracking-[0.14em] text-white/60 transition hover:text-white"
                      >
                        <Share2 className="h-3 w-3" /> {copied === 'sheet' ? 'COPIED' : 'COPY'}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              <p className="mt-4 border-t border-white/8 pt-3 font-data text-[10px] leading-relaxed text-white/55">
                Ticks for the first four come from your giftro itself. The share tick is
                remembered in this browser only.
              </p>
            </div>

            <a
              href="/app"
              className="mt-3 flex min-h-11 items-center gap-1.5 font-data text-[10px] text-white/55 transition hover:text-white/75"
            >
              <ArrowLeft className="h-3 w-3" /> back to the directory
            </a>
          </aside>
        </div>
      </main>
    </div>
  )
}

/* ── Developer surface: API keys and webhooks (F-115 … F-118, F-122, F-125) ── */

const WEBHOOK_EVENT_OPTIONS = ['badge.issued', 'profile.updated'] as const

type ApiKeyRow = {
  id: string
  name: string
  prefix: string
  scopes: string[]
  lastUsedAt: string | null
  createdAt: string
  revokedAt: string | null
}

type WebhookRow = {
  id: string
  url: string
  events: string[]
  active: boolean
  createdAt: string
}

const shortDate = (iso: string | null): string =>
  iso ? (formatMonth(iso.slice(0, 10)) ?? iso.slice(0, 10)) : 'never'

/**
 * Keys and webhooks, both managed by the session cookie (a key must never be
 * able to mint another key). The one secret each create returns is held in
 * component state only: never localStorage, never the URL.
 */
function DeveloperSection() {
  const [keys, setKeys] = useState<ApiKeyRow[] | null>(null)
  const [keyName, setKeyName] = useState('')
  const [createdKey, setCreatedKey] = useState<string | null>(null)

  const [webhooks, setWebhooks] = useState<WebhookRow[] | null>(null)
  const [webhookUrl, setWebhookUrl] = useState('')
  const [webhookEvents, setWebhookEvents] = useState<string[]>([...WEBHOOK_EVENT_OPTIONS])
  const [createdSecret, setCreatedSecret] = useState<string | null>(null)

  const [busy, setBusy] = useState<string | null>('load')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const [keyResult, webhookResult] = await Promise.all([
        api.get<{ keys: ApiKeyRow[] }>('/api/v1/api-keys'),
        api.get<{ webhooks: WebhookRow[] }>('/api/v1/webhooks'),
      ])
      if (cancelled) return
      setBusy(null)
      if (keyResult.ok) setKeys(keyResult.value.keys)
      else setError(keyResult.error.message)
      if (webhookResult.ok) setWebhooks(webhookResult.value.webhooks)
      else setError(webhookResult.error.message)
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const copy = (what: string, value: string) => {
    void navigator.clipboard.writeText(value).then(
      () => {
        setCopied(what)
        window.setTimeout(() => setCopied(null), 1600)
      },
      () => {},
    )
  }

  const createKey = async () => {
    setBusy('key')
    setError('')
    const result = await api.post<{ key: string; apiKey: ApiKeyRow }>('/api/v1/api-keys', {
      name: keyName.trim(),
    })
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setCreatedKey(result.value.key)
    setKeys((current) => [result.value.apiKey, ...(current ?? [])])
    setKeyName('')
  }

  const revokeKey = async (id: string) => {
    setBusy(id)
    setError('')
    const result = await api.delete(`/api/v1/api-keys/${encodeURIComponent(id)}`)
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setKeys(
      (current) =>
        current?.map((key) =>
          key.id === id ? { ...key, revokedAt: new Date().toISOString() } : key,
        ) ?? null,
    )
  }

  const createWebhook = async () => {
    setBusy('webhook')
    setError('')
    const result = await api.post<{ webhook: WebhookRow; secret: string }>('/api/v1/webhooks', {
      url: webhookUrl.trim(),
      events: webhookEvents,
    })
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setCreatedSecret(result.value.secret)
    setWebhooks((current) => [result.value.webhook, ...(current ?? [])])
    setWebhookUrl('')
  }

  const removeWebhook = async (id: string) => {
    setBusy(id)
    setError('')
    const result = await api.delete(`/api/v1/webhooks/${encodeURIComponent(id)}`)
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setWebhooks((current) => current?.filter((webhook) => webhook.id !== id) ?? null)
  }

  const toggleEvent = (event: string) => {
    setWebhookEvents((current) =>
      current.includes(event) ? current.filter((entry) => entry !== event) : [...current, event],
    )
  }

  return (
    <Section
      title="DEVELOPER"
      icon={<Terminal className="h-3 w-3" />}
      blurb="API keys read the public directory at /api/v1. Webhooks push this profile's events to your own endpoint. Both belong to this wallet; a key can never create another key."
    >
      {error && (
        <div className="mb-4">
          <FormError message={error} />
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <span className="font-display text-[10px] tracking-[0.18em] text-white/80">API KEYS</span>
          <span className="flex-1" />
          {busy === 'load' && <Loader2 className="h-3.5 w-3.5 animate-spin text-white/55" />}
        </div>

        {keys === null ? (
          <p className="font-data text-[10px] text-white/55">loading keys</p>
        ) : keys.length === 0 ? (
          <p className="font-data text-[10px] leading-relaxed text-white/55">
            No keys yet. A key reads profiles, badges, orgs and search.
          </p>
        ) : (
          keys.map((key) => (
            <div key={key.id} className="cut-sm border border-white/10 bg-black/30 p-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-display text-[10px] tracking-[0.16em] text-white/80">
                  {key.name}
                </span>
                <span className="font-data text-[10px] text-white/55">
                  gft_{key.prefix}…
                </span>
                <span className="flex-1" />
                {key.revokedAt ? (
                  <span className="font-display text-[9px] tracking-[0.18em] text-pink-500">
                    REVOKED
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void revokeKey(key.id)}
                    disabled={busy !== null}
                    className="cut-sm flex items-center gap-1 border border-pink-500/30 px-2 py-1 font-display text-[9px] tracking-[0.14em] text-pink-500 transition enabled:hover:bg-pink-500/10 disabled:opacity-40"
                  >
                    {busy === key.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Trash2 className="h-3 w-3" />
                    )}
                    REVOKE
                  </button>
                )}
              </div>
              <p className="mt-1 font-data text-[10px] text-white/55">
                {key.scopes.join(' · ')} · created {shortDate(key.createdAt)} · last used{' '}
                {shortDate(key.lastUsedAt)}
              </p>
            </div>
          ))
        )}

        {createdKey && (
          <div className="cut-sm border border-banana-500/30 bg-banana-500/[0.04] p-2.5">
            <p className="font-data text-[10px] leading-relaxed text-banana-500">
              Copy this key now. It is shown once; only a hash is stored.
            </p>
            <button
              type="button"
              onClick={() => copy('key', createdKey)}
              className="cut-sm mt-1.5 flex w-full items-center gap-2 border border-white/10 bg-black/30 px-2.5 py-2 text-left transition hover:border-white/25"
            >
              <span className="min-w-0 flex-1 break-all font-data text-[11px] text-white/70">
                {createdKey}
              </span>
              {copied === 'key' ? (
                <Check className="h-3.5 w-3.5 shrink-0 text-aqua-500" />
              ) : (
                <Copy className="h-3.5 w-3.5 shrink-0 text-white/55" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setCreatedKey(null)}
              className="mt-2 font-display text-[9px] tracking-[0.18em] text-white/55 transition hover:text-white"
            >
              DISMISS
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <Field label="NEW KEY NAME" hint="e.g. ci or partner-dashboard">
              <TextInput
                value={keyName}
                onChange={setKeyName}
                placeholder="my integration"
                maxLength={60}
              />
            </Field>
          </div>
          <PrimaryButton
            onClick={() => void createKey()}
            disabled={busy !== null || !keyName.trim()}
          >
            {busy === 'key' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            CREATE KEY
          </PrimaryButton>
        </div>
      </div>

      <div className="mt-5 space-y-2 border-t border-white/8 pt-4">
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5 font-display text-[10px] tracking-[0.18em] text-white/80">
            <Zap className="h-3 w-3" /> WEBHOOKS
          </span>
          <span className="flex-1" />
        </div>

        {webhooks === null ? (
          <p className="font-data text-[10px] text-white/55">loading webhooks</p>
        ) : webhooks.length === 0 ? (
          <p className="font-data text-[10px] leading-relaxed text-white/55">
            No webhooks yet. Deliveries are signed with HMAC-SHA256 over the
            timestamp and the raw body.
          </p>
        ) : (
          webhooks.map((webhook) => (
            <div key={webhook.id} className="cut-sm border border-white/10 bg-black/30 p-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-data text-[10px] text-white/70">
                  {webhook.url}
                </span>
                <button
                  type="button"
                  onClick={() => void removeWebhook(webhook.id)}
                  disabled={busy !== null}
                  className="cut-sm flex items-center gap-1 border border-white/10 px-2 py-1 font-display text-[9px] tracking-[0.14em] text-white/60 transition enabled:hover:text-pink-500 disabled:opacity-40"
                >
                  {busy === webhook.id ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Trash2 className="h-3 w-3" />
                  )}
                  REMOVE
                </button>
              </div>
              <p className="mt-1 font-data text-[10px] text-white/55">
                {webhook.events.join(' · ')} · added {shortDate(webhook.createdAt)}
              </p>
            </div>
          ))
        )}

        {createdSecret && (
          <div className="cut-sm border border-banana-500/30 bg-banana-500/[0.04] p-2.5">
            <p className="font-data text-[10px] leading-relaxed text-banana-500">
              Signing secret. Copy it now; it is shown once and never listed again.
            </p>
            <button
              type="button"
              onClick={() => copy('secret', createdSecret)}
              className="cut-sm mt-1.5 flex w-full items-center gap-2 border border-white/10 bg-black/30 px-2.5 py-2 text-left transition hover:border-white/25"
            >
              <span className="min-w-0 flex-1 break-all font-data text-[11px] text-white/70">
                {createdSecret}
              </span>
              {copied === 'secret' ? (
                <Check className="h-3.5 w-3.5 shrink-0 text-aqua-500" />
              ) : (
                <Copy className="h-3.5 w-3.5 shrink-0 text-white/55" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setCreatedSecret(null)}
              className="mt-2 font-display text-[9px] tracking-[0.18em] text-white/55 transition hover:text-white"
            >
              DISMISS
            </button>
          </div>
        )}

        <Field label="ENDPOINT URL" hint="https, no loopback">
          <TextInput
            value={webhookUrl}
            onChange={setWebhookUrl}
            placeholder="https://example.com/giftro/webhook"
            maxLength={2048}
          />
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          {WEBHOOK_EVENT_OPTIONS.map((event) => (
            <button
              key={event}
              type="button"
              onClick={() => toggleEvent(event)}
              className={`cut-sm border px-2 py-1 font-data text-[10px] transition ${
                webhookEvents.includes(event)
                  ? 'border-aqua-500/40 bg-aqua-500/10 text-aqua-500'
                  : 'border-white/10 bg-black/30 text-white/55 hover:text-white/80'
              }`}
            >
              {event}
            </button>
          ))}
          <span className="flex-1" />
          <SecondaryButton
            onClick={() => void createWebhook()}
            disabled={busy !== null || !webhookUrl.trim() || webhookEvents.length === 0}
          >
            {busy === 'webhook' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            ADD WEBHOOK
          </SecondaryButton>
        </div>
      </div>
    </Section>
  )
}

function AuraAccountRow({
  account,
  busy,
  copied,
  onCopy,
  onRefresh,
  onUnlink,
}: {
  account: AuraAccountView
  busy: boolean
  copied: string | null
  onCopy: (what: string, value: string) => void
  onRefresh: () => void
  onUnlink: () => void
}) {
  const ProviderIcon = account.provider === 'GITHUB' ? Github : X
  const phrase = account.challenge ? `giftro:${account.challenge}` : null

  return (
    <div className="cut-sm border border-white/10 bg-black/30 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <ProviderIcon className="h-3.5 w-3.5 text-white/60" />
        <span className="font-display text-[10px] tracking-[0.18em] text-white/80">
          {account.provider}
        </span>
        <span className="font-data text-[10px] text-white/55">@{account.username}</span>
        <span className="flex-1" />
        <span
          className={`font-display text-[9px] tracking-[0.18em] ${
            account.verified ? 'text-aqua-500' : 'text-banana-500'
          }`}
        >
          {account.verified ? 'VERIFIED' : 'NOT VERIFIED'}
        </span>
      </div>

      {account.verified ? (
        <p className="mt-2 font-data text-[10px] leading-relaxed text-white/55">
          +{account.score.toLocaleString()} base Aura
          {account.refreshedAt
            ? ` · refreshed ${
                formatMonth(account.refreshedAt.slice(0, 10)) ??
                account.refreshedAt.slice(0, 10)
              }`
            : ''}
        </p>
      ) : phrase ? (
        <div className="mt-2">
          <p className="font-data text-[10px] leading-relaxed text-white/55">
            Put this in your GitHub bio, then press REFRESH:
          </p>
          <button
            type="button"
            onClick={() => onCopy('challenge', phrase)}
            className="cut-sm mt-1.5 flex w-full items-center gap-2 border border-white/10 bg-black/30 px-2.5 py-2 text-left transition hover:border-white/25"
          >
            <span className="min-w-0 flex-1 font-data text-[11px] text-white/70">{phrase}</span>
            {copied === 'challenge' ? (
              <Check className="h-3.5 w-3.5 shrink-0 text-aqua-500" />
            ) : (
              <Copy className="h-3.5 w-3.5 shrink-0 text-white/55" />
            )}
          </button>
        </div>
      ) : (
        <p className="mt-2 font-data text-[10px] text-white/55">
          Verification was never started. Link the account again.
        </p>
      )}

      <div className="mt-2 flex flex-wrap gap-2">
        <SecondaryButton onClick={onRefresh} disabled={busy}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} REFRESH
        </SecondaryButton>
        <SecondaryButton onClick={onUnlink} disabled={busy}>
          <Trash2 className="h-3.5 w-3.5" /> UNLINK
        </SecondaryButton>
      </div>
    </div>
  )
}

/* ── F-022: linked wallets ─────────────────────────────────────────────── */

type WalletList = {
  primary: string | null
  linked: { address: string; label: string | null; createdAt: string }[]
}

function shortWallet(address: string): string {
  return address.length > 12 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address
}

function LinkedWallets({ address }: { address: string }) {
  const [wallets, setWallets] = useState<WalletList | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    void api.get<WalletList>('/api/account/wallets').then((result) => {
      if (cancelled) return
      if (result.ok) setWallets(result.value)
      else setError(result.error.message)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const makePrimary = async (wallet: string) => {
    setBusy(wallet)
    setError('')
    const result = await api.post<WalletList>(
      `/api/account/wallets/${encodeURIComponent(wallet)}/primary`,
      undefined,
    )
    setBusy(null)
    if (result.ok) setWallets(result.value)
    else setError(result.error.message)
  }

  const unlink = async (wallet: string) => {
    setBusy(wallet)
    setError('')
    const result = await api.delete(`/api/account/wallets/${encodeURIComponent(wallet)}`)
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    // Unlinking the wallet this browser is signed in as ends the session.
    if (wallet === address) {
      window.location.href = '/'
      return
    }
    setWallets(
      (current) =>
        current && { ...current, linked: current.linked.filter((row) => row.address !== wallet) },
    )
  }

  const row = (
    wallet: string,
    primary: boolean,
  ) => (
    <div
      key={wallet}
      className="cut-sm flex flex-wrap items-center gap-2 border border-white/10 bg-black/30 px-2.5 py-2"
    >
      <Wallet className="h-3.5 w-3.5 shrink-0 text-white/55" />
      <span className="min-w-0 flex-1 break-all font-data text-[11px] text-white/70">
        {shortWallet(wallet)}
        {wallet === address ? ' · this browser' : ''}
      </span>
      {primary ? (
        <span className="font-display text-[9px] tracking-[0.18em] text-aqua-500">PRIMARY</span>
      ) : (
        <>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void makePrimary(wallet)}
            className="font-display text-[9px] tracking-[0.14em] text-white/55 transition enabled:hover:text-white disabled:opacity-40"
          >
            {busy === wallet ? <Loader2 className="h-3 w-3 animate-spin" /> : 'MAKE PRIMARY'}
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void unlink(wallet)}
            className="font-display text-[9px] tracking-[0.14em] text-pink-500/80 transition enabled:hover:text-pink-500 disabled:opacity-40"
          >
            UNLINK
          </button>
        </>
      )}
    </div>
  )

  return (
    <div className="mt-4 border-t border-white/8 pt-3">
      <div className="mb-2 flex items-center gap-2">
        <span className="font-display text-[10px] tracking-[0.18em] text-white/80">
          LINKED WALLETS
        </span>
        <span className="flex-1" />
        <a
          href="/settings/link-wallet"
          className="font-display text-[9px] tracking-[0.14em] text-white/55 transition hover:text-white"
        >
          + LINK ANOTHER
        </a>
      </div>

      {wallets === null ? (
        <p className="font-data text-[10px] text-white/55">loading wallets</p>
      ) : (
        <div className="space-y-1.5">
          {wallets.primary && row(wallets.primary, true)}
          {wallets.linked.map((wallet) => row(wallet.address, false))}
          {wallets.linked.length === 0 && (
            <p className="font-data text-[10px] leading-relaxed text-white/55">
              No extra wallets. A linked wallet can sign in and edit exactly like the primary
              one.
            </p>
          )}
        </div>
      )}

      {error && <p className="mt-2 font-data text-[10px] text-pink-500">{error}</p>}
    </div>
  )
}

/* ── F-032: handle rename ──────────────────────────────────────────────── */

function HandleRename({ current }: { current: string }) {
  const [handle, setHandle] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const rename = async () => {
    setBusy(true)
    setError('')
    const result = await api.post<Profile>('/api/account/handle', { handle: handle.trim() })
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    // The page was rendered for the old handle; a reload is the honest refresh.
    window.location.href = '/settings'
  }

  return (
    <div>
      <Field label="NEW HANDLE" hint={`currently ${current}`} error={error}>
        <div className="flex items-center gap-0">
          <span className="cut-sm shrink-0 border border-r-0 border-white/12 bg-black/25 px-3 py-2 font-data text-[13px] text-white/55">
            giftro.fun/
          </span>
          <TextInput
            value={handle}
            onChange={(value) => setHandle(value.toLowerCase())}
            placeholder={current}
            maxLength={32}
          />
        </div>
      </Field>
      <div className="mt-3">
        <PrimaryButton
          onClick={() => void rename()}
          disabled={busy || !handle.trim() || handle.trim() === current}
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          {busy ? 'RENAMING' : 'RENAME'}
        </PrimaryButton>
      </div>
    </div>
  )
}

/* ── F-023: sessions ───────────────────────────────────────────────────── */

type SessionSummary = {
  id: string
  createdAt: string
  lastSeenAt: string
  userAgent: string | null
  current: boolean
}

function when(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function Sessions() {
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = async () => {
    const result = await api.get<{ sessions: SessionSummary[] }>('/api/account/sessions')
    if (result.ok) setSessions(result.value.sessions)
    else setError(result.error.message)
  }

  useEffect(() => {
    let cancelled = false
    void api.get<{ sessions: SessionSummary[] }>('/api/account/sessions').then((result) => {
      if (cancelled) return
      if (result.ok) setSessions(result.value.sessions)
      else setError(result.error.message)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const revokeOthers = async () => {
    setBusy(true)
    setError('')
    const result = await api.post('/api/account/sessions/revoke-others', undefined)
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    await load()
  }

  const others = sessions?.filter((session) => !session.current).length ?? 0

  return (
    <div>
      {sessions === null ? (
        <p className="font-data text-[10px] text-white/55">loading sessions</p>
      ) : (
        <div className="space-y-1.5">
          {sessions.map((session) => (
            <div
              key={session.id}
              className="cut-sm flex flex-wrap items-center gap-2 border border-white/10 bg-black/30 px-2.5 py-2"
            >
              <span className="min-w-0 flex-1 font-data text-[11px] text-white/70">
                {session.userAgent ?? 'Unknown device'}
                {session.current && (
                  <span className="ml-1.5 font-display text-[9px] tracking-[0.14em] text-aqua-500">
                    THIS BROWSER
                  </span>
                )}
              </span>
              <span className="font-data text-[10px] text-white/55">
                seen {when(session.lastSeenAt)}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <SecondaryButton onClick={() => void revokeOthers()} disabled={busy || others === 0}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogOut className="h-3.5 w-3.5" />}
          REVOKE OTHER DEVICES
        </SecondaryButton>
        <span className="font-data text-[10px] text-white/55">
          {others === 0 ? 'No other devices.' : `${others} other device${others === 1 ? '' : 's'}.`}
        </span>
      </div>

      {error && <p className="mt-2 font-data text-[10px] text-pink-500">{error}</p>}
    </div>
  )
}

/* ── F-035: email a recovery link ──────────────────────────────────────── */

function RecoveryRequest({ email }: { email: string }) {
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')

  const request = async () => {
    setBusy(true)
    setError('')
    const result = await api.post('/api/recovery/request', { email })
    setBusy(false)
    if (result.ok) setSent(true)
    else setError(result.error.message)
  }

  return (
    <div className="mt-4 border-t border-white/8 pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display text-[10px] tracking-[0.18em] text-white/80">RECOVERY</span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => void request()}
          disabled={busy || sent}
          className="font-display text-[9px] tracking-[0.14em] text-white/55 transition enabled:hover:text-white disabled:opacity-40"
        >
          {busy ? 'QUEUEING…' : sent ? 'QUEUED' : 'EMAIL A RECOVERY LINK'}
        </button>
      </div>
      <p className="mt-1.5 font-data text-[10px] leading-relaxed text-white/55">
        {sent
          ? 'Queued to the outbox. Nothing sends until this deployment binds an email provider.'
          : `Sends a one-time link to ${email}. It is the alternate way in if you lose the wallet.`}
      </p>
      {error && <p className="mt-1.5 font-data text-[10px] text-pink-500">{error}</p>}
    </div>
  )
}

/* ── F-108: org plan and limits ────────────────────────────────────────── */

type PlanView = {
  id: 'FREE' | 'ORG' | 'ORG_PLUS'
  label: string
  priceCents: number
  termDays: number
  badgeIssuanceLimit: number
  seatLimit: number
  blurb: string
  purchasable: boolean
}

type PendingPlanView = {
  id: string
  plan: 'ORG' | 'ORG_PLUS'
  priceCents: number
  status: string
  createdAt: string
  payment: PaymentQuoteView | null
}

type SubscriptionView = {
  applies: boolean
  plan: 'FREE' | 'ORG' | 'ORG_PLUS'
  label: string
  source: 'DEFAULT' | 'GRANDFATHERED' | 'PURCHASE'
  status: 'NONE' | 'ACTIVE' | 'EXPIRED' | 'CANCELLED'
  current: boolean
  startedAt: string | null
  endsAt: string | null
  paidAt: string | null
  windowStart: string
  limits: { badgeIssuanceLimit: number; seatLimit: number }
  usage: { badgesIssued: number; seats: number }
  remaining: { badges: number; seats: number }
  plans: PlanView[]
  pending: PendingPlanView | null
}

const centsText = (value: number) =>
  value % 100 === 0 ? `$${value / 100}` : `$${(value / 100).toFixed(2)}`

/**
 * The org's plan, what it allows, and how to change it.
 *
 * Every number is the server's (GET /api/subscription resolves the plan from
 * the stored entitlement and counts usage from live rows). The BUY button only
 * starts a checkout: the plan changes after the transfer is verified, and the
 * copy says "one term, no auto-renew" because that is exactly what is sold.
 */
function SubscriptionSection() {
  const [view, setView] = useState<SubscriptionView | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [active, setActive] = useState<PaymentTarget | null>(null)

  const load = async () => {
    const result = await api.get<SubscriptionView>('/api/subscription')
    if (result.ok) {
      setView(result.value)
      setError('')
    } else {
      setError(result.error.message)
    }
  }

  useEffect(() => {
    let cancelled = false
    void api.get<SubscriptionView>('/api/subscription').then((result) => {
      if (cancelled) return
      if (result.ok) setView(result.value)
      else setError(result.error.message)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const start = async (plan: 'ORG' | 'ORG_PLUS') => {
    setBusy(plan)
    setError('')
    const result = await api.post<{
      purchase: PendingPlanView
      payment: PaymentQuoteView
    }>('/api/subscription/quote', { plan })
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setActive({
      id: result.value.purchase.id,
      label: `${plan} plan`,
      priceCents: result.value.purchase.priceCents,
      payment: result.value.payment,
      verifyPath: '/api/subscription/verify',
    })
  }

  const openPending = (pending: PendingPlanView) => {
    if (!pending.payment) return
    setActive({
      id: pending.id,
      label: `${pending.plan} plan`,
      priceCents: pending.priceCents,
      payment: pending.payment,
      verifyPath: '/api/subscription/verify',
    })
  }

  return (
    <Section
      title="ORG PLAN"
      icon={<Zap className="h-3 w-3" />}
      blurb="What this org may issue and how many people may help. One term at a time, paid in SOL by the org wallet; there is no auto-renew."
    >
      {view === null ? (
        <p className="flex items-center gap-2 font-data text-[10px] text-white/55">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> loading plan
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-2 border-b border-white/8 pb-3">
            <span className="font-display text-[11px] tracking-[0.18em] text-white/80">
              {view.label}
            </span>
            <span
              className={`font-display text-[9px] tracking-[0.18em] ${
                view.current ? 'text-aqua-500' : 'text-banana-500'
              }`}
            >
              {view.current ? 'ACTIVE' : view.status === 'NONE' ? 'DEFAULT' : view.status}
            </span>
            {view.source === 'GRANDFATHERED' && (
              <span className="font-data text-[9px] text-white/45">grandfathered</span>
            )}
            <span className="flex-1" />
            <span className="font-data text-[10px] text-white/55">
              {view.endsAt ? `term ends ${view.endsAt.slice(0, 10)}` : 'no end date'}
            </span>
          </div>

          <dl className="mt-3 grid grid-cols-2 gap-2 font-data text-[10px]">
            <div className="cut-sm border border-white/10 bg-black/30 px-2.5 py-2">
              <dt className="text-white/45">ISSUANCE · LAST 30 DAYS</dt>
              <dd className="mt-0.5 text-white/80">
                {view.usage.badgesIssued} / {view.limits.badgeIssuanceLimit}
              </dd>
            </div>
            <div className="cut-sm border border-white/10 bg-black/30 px-2.5 py-2">
              <dt className="text-white/45">SEATS</dt>
              <dd className="mt-0.5 text-white/80">
                {view.usage.seats} / {view.limits.seatLimit}
              </dd>
            </div>
          </dl>

          <div className="mt-3 space-y-2">
            {view.plans
              .filter((plan) => plan.purchasable)
              .map((plan) => {
                const isLower = view.plan === 'ORG_PLUS' && plan.id === 'ORG'
                return (
                  <div
                    key={plan.id}
                    className="cut-sm flex flex-wrap items-center gap-2 border border-white/10 bg-black/30 px-2.5 py-2"
                  >
                    <span className="font-display text-[10px] tracking-[0.16em] text-white/80">
                      {plan.label}
                    </span>
                    <span className="font-data text-[10px] text-white/45">
                      {centsText(plan.priceCents)} · {plan.termDays}d · {plan.badgeIssuanceLimit}{' '}
                      issues · {plan.seatLimit} seats
                    </span>
                    <span className="flex-1" />
                    <button
                      type="button"
                      disabled={busy !== null || isLower}
                      onClick={() => void start(plan.id as 'ORG' | 'ORG_PLUS')}
                      className="cut-sm border border-aqua-500/40 bg-aqua-500/10 px-2 py-0.5 font-display text-[9px] tracking-[0.18em] text-aqua-500 transition enabled:hover:bg-aqua-500/20 disabled:opacity-35"
                    >
                      {busy === plan.id ? <Loader2 className="h-3 w-3 animate-spin" /> : 'BUY A TERM'}
                    </button>
                  </div>
                )
              })}
          </div>

          {view.pending && (
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/8 pt-3">
              <span className="font-display text-[10px] tracking-[0.16em] text-banana-500">
                PENDING PAYMENT
              </span>
              <span className="font-data text-[10px] text-white/45">
                {view.pending.plan} · {centsText(view.pending.priceCents)}
              </span>
              <span className="flex-1" />
              {view.pending.payment && (
                <button
                  type="button"
                  onClick={() => openPending(view.pending!)}
                  className="cut-sm border border-banana-500/40 bg-banana-500/10 px-2 py-0.5 font-display text-[9px] tracking-[0.18em] text-banana-500"
                >
                  PAY
                </button>
              )}
            </div>
          )}

          {active && (
            <div className="mt-3">
              <PaymentDialog
                target={active}
                onPaid={() => {
                  setActive(null)
                  void load()
                }}
                onClose={() => setActive(null)}
              />
            </div>
          )}
        </>
      )}

      {error && <p className="mt-2 font-data text-[10px] text-pink-500">{error}</p>}
    </Section>
  )
}

function Section({
  title,
  icon,
  blurb,
  children,
  tone = 'normal',
}: {
  title: string
  icon?: React.ReactNode
  blurb?: string
  children: React.ReactNode
  tone?: 'normal' | 'danger'
}) {
  const danger = tone === 'danger'

  return (
    <section
      className={`cut-lg border p-4 md:p-5 ${
        danger ? 'border-pink-500/25 bg-pink-500/[0.03]' : 'border-white/10 bg-black/25'
      }`}
    >
      <h2
        className={`flex items-center gap-1.5 font-display text-[11px] tracking-[0.2em] ${
          danger ? 'text-pink-500' : 'text-white/80'
        }`}
      >
        {icon}
        {title}
      </h2>
      {blurb && (
        <p className="mt-2 font-data text-[11px] leading-relaxed text-white/55">{blurb}</p>
      )}
      <div className="mt-4">{children}</div>
    </section>
  )
}
