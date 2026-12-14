// The org console at /<handle>/manage.
//
// This mirrors the gate in `requireOrgAccess` (owner, then invited member by
// role) so a wallet that cannot act is told so before it fills a form in. It
// grants nothing: every request it sends is checked again in the handler.

import { useCallback, useEffect, useState } from 'react'
import { AccountControl } from '../account/AccountControl'
import {
  WalletGateConnect,
  WalletGateLoading,
  WalletGateMismatch,
  WalletGateSignIn,
} from '../auth/WalletGate'
import { Choice, Field, FormError, PrimaryButton, TextArea, TextInput } from '../forms/controls'
import { SkeletonText } from '../ui/Skeleton'
import { ArrowLeft, BadgeCheck, CalendarDays, Check, Copy, Loader2, Plus, ScrollText, Sparkles, Trash2, TrendingUp, Trophy, Users } from '../icons'
import { useWalletSession } from '../../hooks/useWalletSession'
import { api } from '../../lib/api/client'
import { badgeMintErrorMessage } from '../../lib/mint/badge'
import type { PublicMintConfig } from '../../lib/mint/config'
import type {
  Badge,
  BadgeAuditEntry,
  BadgeTemplate,
  IssuedBadge,
  OrgMember,
} from '../../lib/db/badge'
import type { Profile } from '../../lib/db/profile'
import type { EventWithOrg } from '../../lib/db/event'
import type { OrgAnalytics } from '../../lib/db/org'
import { BADGE_AURA, BADGE_KINDS, INVITABLE_ORG_ROLES, type BadgeKind, type OrgRole } from '../../lib/validation/badge'
import { WalletProvider } from '../providers/WalletProvider'
import { ErrorBoundary } from '../ui/ErrorBoundary'
import { Wordmark } from '../Wordmark'
import { ACCENT, Chip, Panel, PanelHead, Stat } from '../sheet/ui'
import { EventPanel } from './EventPanel'

type Access = {
  handle: string
  displayName: string
  role: OrgRole
  verified: boolean
  /** F-095: which cluster the mint buttons act on; null when minting is off. */
  cluster: PublicMintConfig['cluster'] | null
}

type Tab = 'TEMPLATES' | 'ISSUE' | 'ISSUED' | 'EVENTS' | 'TEAM' | 'ANALYTICS' | 'AUDIT'

const TABS: readonly { id: Tab; label: string; icon: typeof Trophy }[] = [
  { id: 'TEMPLATES', label: 'TEMPLATES', icon: Trophy },
  { id: 'ISSUE', label: 'ISSUE', icon: Plus },
  { id: 'ISSUED', label: 'ISSUED', icon: BadgeCheck },
  { id: 'EVENTS', label: 'EVENTS', icon: CalendarDays },
  { id: 'TEAM', label: 'TEAM', icon: Users },
  { id: 'ANALYTICS', label: 'ANALYTICS', icon: TrendingUp },
  { id: 'AUDIT', label: 'AUDIT', icon: ScrollText },
]

const KIND_ACCENT: Record<BadgeKind, 'banana' | 'sky' | 'aqua'> = {
  AWARD: 'banana',
  MEMBERSHIP: 'sky',
  ATTENDANCE: 'aqua',
}

const STATUS_ACCENT: Record<Badge['status'], 'banana' | 'aqua' | 'pink'> = {
  PENDING: 'banana',
  CLAIMED: 'aqua',
  REVOKED: 'pink',
}

function shortWallet(wallet: string | null): string {
  if (!wallet) return '—'
  return `${wallet.slice(0, 4)}…${wallet.slice(-4)}`
}

export function OrgConsole({ profile }: { profile: Profile }) {
  // The console is one island, so an uncaught render error unmounts all of it
  // and leaves a blank rectangle. The boundary keeps the shell alive and offers
  // retry/reload; errors in handlers or effects still surface the normal way.
  return (
    <ErrorBoundary label="org-console">
      <WalletProvider>
        <Console profile={profile} />
      </WalletProvider>
    </ErrorBoundary>
  )
}

function Console({ profile }: { profile: Profile }) {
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

  const [tab, setTab] = useState<Tab>('TEMPLATES')
  const [access, setAccess] = useState<Access | null>(null)
  const [accessError, setAccessError] = useState('')

  const [templates, setTemplates] = useState<BadgeTemplate[]>([])
  const [issued, setIssued] = useState<IssuedBadge[]>([])
  const [events, setEvents] = useState<EventWithOrg[]>([])
  const [members, setMembers] = useState<{ ownerId: string | null; members: OrgMember[] } | null>(null)
  const [analytics, setAnalytics] = useState<OrgAnalytics | null>(null)
  const [audit, setAudit] = useState<BadgeAuditEntry[]>([])
  const [refreshKey, setRefreshKey] = useState(0)

  const refresh = useCallback(() => setRefreshKey((key) => key + 1), [])

  useEffect(() => {
    if (!signedIn) return

    let cancelled = false
    const load = async () => {
      const accessResult = await api.get<Access>(`/api/org/${profile.handle}/access`)
      if (cancelled) return
      if (!accessResult.ok) {
        setAccessError(accessResult.error.message)
        setAccess(null)
        return
      }
      setAccessError('')
      setAccess(accessResult.value)

      const [templateResult, issuedResult, memberResult, auditResult, eventResult, analyticsResult] =
        await Promise.all([
          api.get<{ templates: BadgeTemplate[] }>(`/api/org/${profile.handle}/badges/templates`),
          api.get<{ badges: IssuedBadge[] }>(`/api/org/${profile.handle}/badges`),
          api.get<{ ownerId: string | null; members: OrgMember[] }>(
            `/api/org/${profile.handle}/members`,
          ),
          api.get<{ entries: BadgeAuditEntry[] }>(`/api/org/${profile.handle}/badges/audit`),
          api.get<{ events: EventWithOrg[] }>(`/api/org/${profile.handle}/events`),
          api.get<OrgAnalytics>(`/api/org/${profile.handle}/analytics`),
        ])
      if (cancelled) return

      if (templateResult.ok) setTemplates(templateResult.value.templates)
      if (issuedResult.ok) setIssued(issuedResult.value.badges)
      if (memberResult.ok) setMembers(memberResult.value)
      if (auditResult.ok) setAudit(auditResult.value.entries)
      if (eventResult.ok) setEvents(eventResult.value.events)
      if (analyticsResult.ok) setAnalytics(analyticsResult.value)
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [signedIn, profile.handle, refreshKey])

  if (!ready) return <WalletGateLoading />

  if (!signedIn) {
    return connected || signingIn ? (
      <WalletGateSignIn
        message={`Verify your wallet to manage giftro.fun/${profile.handle}.`}
        address={walletAddress}
        onSignIn={signIn}
        onSwitchWallet={switchWallet}
        signingIn={signingIn}
      />
    ) : (
      <WalletGateConnect
        message={`Connect a wallet that manages giftro.fun/${profile.handle}.`}
        onConnect={connect}
      />
    )
  }

  if (accessError) {
    return (
      <WalletGateMismatch
        message={`The wallet you're signed in with can't manage giftro.fun/${profile.handle}.`}
        address={address}
        onSwitchWallet={switchWallet}
      />
    )
  }

  if (!access) return <WalletGateLoading />

  const canIssue = access.role === 'OWNER' || access.role === 'ISSUER'
  const canAdmin = access.role === 'OWNER'
  const claimed = issued.filter((badge) => badge.status === 'CLAIMED')
  const pending = issued.filter((badge) => badge.status === 'PENDING')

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
            MANAGING giftro.fun/{profile.handle}
          </span>
          <span className="flex-1" />
          <a
            href={`/${profile.handle}`}
            className="cut-sm slab flex shrink-0 items-center gap-1.5 px-2.5 py-1.5 font-display text-[10px] tracking-[0.2em] text-white/65 transition hover:text-white"
          >
            <ArrowLeft className="h-3 w-3" />
            <span className="hidden lg:inline">VIEW SHEET</span>
          </a>
          <AccountControl />
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-5xl px-4 py-7 md:px-6">
        <div className="mb-6 flex flex-wrap items-center gap-2">
          <h1 className="font-display text-xl font-bold tracking-tight md:text-2xl">ORG CONSOLE</h1>
          <Chip accent={access.role === 'OWNER' ? 'lavender' : 'sky'}>{access.role}</Chip>
          {access.verified && (
            <Chip accent="aqua">
              <BadgeCheck className="mr-1 inline h-3 w-3 align-[-1px]" />
              VERIFIED
            </Chip>
          )}
          <span className="ml-auto font-data text-[10px] text-white/55">
            {shortWallet(address)}
          </span>
        </div>

        <div className="mb-6 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="TEMPLATES" value={String(templates.length)} accent="lavender" />
          <Stat label="CLAIMED" value={String(claimed.length)} accent="aqua" />
          <Stat label="PENDING" value={String(pending.length)} accent="banana" />
          <Stat label="MEMBERS" value={String((members?.members.length ?? 0) + 1)} accent="sky" />
        </div>

        <nav className="mb-7 flex flex-wrap gap-1.5">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`cut-sm flex items-center gap-1.5 border px-3 py-1.5 font-display text-[10px] tracking-[0.18em] transition ${
                tab === id
                  ? 'border-aqua-500/45 bg-aqua-500/12 text-aqua-500'
                  : 'border-white/10 bg-black/30 text-white/55 hover:text-white/75'
              }`}
            >
              <Icon className="h-3 w-3" />
              {label}
            </button>
          ))}
        </nav>

        {tab === 'TEMPLATES' && (
          <TemplatesPanel
            handle={profile.handle}
            templates={templates}
            canIssue={canIssue}
            onChanged={refresh}
          />
        )}

        {tab === 'ISSUE' && (
          <IssuePanel
            handle={profile.handle}
            templates={templates}
            canIssue={canIssue}
            onChanged={refresh}
          />
        )}

        {tab === 'ISSUED' && (
          <IssuedPanel
            handle={profile.handle}
            badges={issued}
            canIssue={canIssue}
            cluster={access.cluster}
            onChanged={refresh}
          />
        )}

        {tab === 'EVENTS' && (
          <EventPanel
            handle={profile.handle}
            events={events}
            canIssue={canIssue}
            onChanged={refresh}
          />
        )}

        {tab === 'TEAM' && (
          <TeamPanel
            handle={profile.handle}
            data={members}
            canAdmin={canAdmin}
            onChanged={refresh}
          />
        )}

        {tab === 'ANALYTICS' && <AnalyticsPanel analytics={analytics} />}

        {tab === 'AUDIT' && <AuditPanel entries={audit} />}
      </main>
    </div>
  )
}

/* ── Templates ─────────────────────────────────────────────────────────── */

function TemplatesPanel({
  handle,
  templates,
  canIssue,
  onChanged,
}: {
  handle: string
  templates: BadgeTemplate[]
  canIssue: boolean
  onChanged: () => void
}) {
  const [kind, setKind] = useState<BadgeKind>('MEMBERSHIP')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const create = async () => {
    setBusy(true)
    setError('')
    const result = await api.post<BadgeTemplate>(`/api/org/${handle}/badges/templates`, {
      kind,
      name,
      description: description || null,
    })
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setName('')
    setDescription('')
    onChanged()
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <Panel accent="lavender">
        <PanelHead
          icon={<Trophy className="h-3.5 w-3.5" />}
          title="TEMPLATES"
          meta={`${templates.length}`}
          accent="lavender"
        />
        {templates.length === 0 ? (
          <p className="px-4 py-8 text-center font-data text-[11px] text-white/55">
            No templates yet. A template is the claim itself — “Devcon attendee”,
            “Core contributor” — and every badge is one issue of it.
          </p>
        ) : (
          <ul className="divide-y divide-white/8">
            {templates.map((template) => (
              <li key={template.id} className="flex items-center gap-3 px-4 py-3">
                <span
                  className="cut-sm flex h-8 w-8 shrink-0 items-center justify-center border"
                  style={{
                    color: ACCENT[KIND_ACCENT[template.kind]],
                    borderColor: `color-mix(in srgb, ${ACCENT[KIND_ACCENT[template.kind]]} 35%, transparent)`,
                    background: `color-mix(in srgb, ${ACCENT[KIND_ACCENT[template.kind]]} 10%, transparent)`,
                  }}
                >
                  <Trophy className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-display text-[12px] tracking-[0.14em] text-white">
                    {template.name}
                  </div>
                  <div className="font-data text-[9px] text-white/55">
                    {template.kind} · +{BADGE_AURA[template.kind]} AURA
                    {template.description ? ` · ${template.description}` : ''}
                  </div>
                </div>
                <span className="shrink-0 font-data text-[10px] text-white/55">
                  {template.issuedCount} issued
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel accent="aqua">
        <PanelHead icon={<Plus className="h-3.5 w-3.5" />} title="NEW TEMPLATE" accent="aqua" />
        <div className="space-y-4 p-4">
          {canIssue ? (
            <>
              <Field label="KIND">
                <Choice
                  options={BADGE_KINDS.map((value) => ({ value, label: value }))}
                  value={kind}
                  onChange={setKind}
                  columns={3}
                />
              </Field>
              <Field label="NAME" hint="unique per org">
                <TextInput value={name} onChange={setName} maxLength={80} placeholder="Devcon 2026 attendee" />
              </Field>
              <Field label="DESCRIPTION" hint="optional">
                <TextInput
                  value={description}
                  onChange={setDescription}
                  maxLength={280}
                  placeholder="What this badge means"
                />
              </Field>
              {error && <FormError message={error} />}
              <PrimaryButton onClick={() => void create()} disabled={busy || name.trim().length === 0}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                CREATE TEMPLATE
              </PrimaryButton>
            </>
          ) : (
            <p className="font-data text-[11px] text-white/55">
              Your role can read templates but not create them. Ask the org owner
              for ISSUER access.
            </p>
          )}
        </div>
      </Panel>
    </div>
  )
}

/* ── Issue ─────────────────────────────────────────────────────────────── */

function IssuePanel({
  handle,
  templates,
  canIssue,
  onChanged,
}: {
  handle: string
  templates: BadgeTemplate[]
  canIssue: boolean
  onChanged: () => void
}) {
  const [templateId, setTemplateId] = useState('')
  const [recipient, setRecipient] = useState('')
  const [note, setNote] = useState('')
  const [csv, setCsv] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const activeTemplate = templateId || templates[0]?.id || ''

  const issue = async () => {
    setBusy(true)
    setError('')
    setMessage('')
    const result = await api.post<Badge>(`/api/org/${handle}/badges`, {
      templateId: activeTemplate,
      recipient,
      note: note || null,
    })
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setRecipient('')
    setNote('')
    setMessage(
      result.value.status === 'PENDING'
        ? `Issued. Claim code: ${result.value.claimCode ?? '—'}`
        : 'Issued and already on the recipient’s sheet.',
    )
    onChanged()
  }

  const issueBatch = async () => {
    setBusy(true)
    setError('')
    setMessage('')
    const result = await api.post<{ issued: Badge[]; failed: { line: number | null; message: string }[] }>(
      `/api/org/${handle}/badges/batch`,
      { templateId: activeTemplate, csv },
    )
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setMessage(
      `Issued ${result.value.issued.length}` +
        (result.value.failed.length > 0
          ? ` · ${result.value.failed.length} failed (${result.value.failed
              .slice(0, 3)
              .map((failure) => `line ${failure.line ?? '?'}: ${failure.message}`)
              .join('; ')})`
          : ''),
    )
    if (result.value.issued.length > 0) setCsv('')
    onChanged()
  }

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Panel accent="aqua">
        <PanelHead icon={<Plus className="h-3.5 w-3.5" />} title="ISSUE ONE" accent="aqua" />
        <div className="space-y-4 p-4">
          {canIssue ? (
            <>
              <TemplatePicker templates={templates} value={activeTemplate} onChange={setTemplateId} />
              <Field label="RECIPIENT" hint="handle or wallet">
                <TextInput
                  value={recipient}
                  onChange={setRecipient}
                  maxLength={64}
                  placeholder="niraj · @niraj · 7xKX…"
                />
              </Field>
              <Field label="NOTE" hint="optional, public">
                <TextInput value={note} onChange={setNote} maxLength={280} placeholder="Why they earned it" />
              </Field>
              {error && <FormError message={error} />}
              {message && (
                <p className="flex items-start gap-1.5 font-data text-[10px] text-aqua-500">
                  <Check className="mt-px h-3 w-3 shrink-0" /> {message}
                </p>
              )}
              <PrimaryButton
                onClick={() => void issue()}
                disabled={busy || !activeTemplate || recipient.trim().length === 0}
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BadgeCheck className="h-3.5 w-3.5" />}
                ISSUE BADGE
              </PrimaryButton>
            </>
          ) : (
            <p className="font-data text-[11px] text-white/55">Viewers cannot issue badges.</p>
          )}
        </div>
      </Panel>

      <Panel accent="banana">
        <PanelHead icon={<ScrollText className="h-3.5 w-3.5" />} title="BATCH (CSV)" accent="banana" />
        <div className="space-y-4 p-4">
          {canIssue ? (
            <>
              <TemplatePicker templates={templates} value={activeTemplate} onChange={setTemplateId} />
              <Field label="ROWS" hint="recipient[,note] per line">
                <TextArea
                  value={csv}
                  onChange={setCsv}
                  rows={8}
                  placeholder={'niraj,core contributor\n@ploy,volunteer\n7xKX…,speaker'}
                />
              </Field>
              {error && <FormError message={error} />}
              {message && <p className="font-data text-[10px] text-banana-500">{message}</p>}
              <PrimaryButton
                onClick={() => void issueBatch()}
                disabled={busy || !activeTemplate || csv.trim().length === 0}
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScrollText className="h-3.5 w-3.5" />}
                ISSUE BATCH
              </PrimaryButton>
            </>
          ) : (
            <p className="font-data text-[11px] text-white/55">Viewers cannot issue badges.</p>
          )}
        </div>
      </Panel>
    </div>
  )
}

function TemplatePicker({
  templates,
  value,
  onChange,
}: {
  templates: BadgeTemplate[]
  value: string
  onChange: (value: string) => void
}) {
  if (templates.length === 0) {
    return <p className="font-data text-[11px] text-white/55">Create a template first.</p>
  }
  return (
    <Field label="TEMPLATE">
      <div className="flex flex-wrap gap-1.5">
        {templates.map((template) => (
          <button
            key={template.id}
            type="button"
            onClick={() => onChange(template.id)}
            aria-pressed={value === template.id}
            className={`cut-sm border px-2.5 py-1.5 font-display text-[10px] tracking-[0.14em] transition ${
              value === template.id
                ? 'border-aqua-500/45 bg-aqua-500/12 text-aqua-500'
                : 'border-white/10 bg-black/30 text-white/55 hover:text-white/75'
            }`}
          >
            {template.name}
          </button>
        ))}
      </div>
    </Field>
  )
}

/* ── Issued ────────────────────────────────────────────────────────────── */

type BadgeMintTarget = {
  config: PublicMintConfig
  metadataPath: string
  assetName: string
  recipientWallet: string
}

function IssuedPanel({
  handle,
  badges,
  canIssue,
  cluster,
  onChanged,
}: {
  handle: string
  badges: IssuedBadge[]
  canIssue: boolean
  /** F-095: what the mint button will act on. Null when minting is off. */
  cluster: PublicMintConfig['cluster'] | null
  onChanged: () => void
}) {
  const [error, setError] = useState('')
  const [minting, setMinting] = useState<string | null>(null)
  const { signer } = useWalletSession()

  const revoke = async (id: string) => {
    setError('')
    const result = await api.delete(`/api/badge/${id}`)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    onChanged()
  }

  /**
   * The org signs and pays; the recipient owns the asset. The transaction
   * module is imported on the click, exactly like the profile mint dialog, so
   * an org console visit that never mints never downloads Umi.
   */
  const mint = async (badge: IssuedBadge) => {
    setError('')
    if (!badge.recipientWallet) {
      setError('That badge has no recipient wallet to own the asset.')
      return
    }
    if (!signer) {
      setError('Connect a wallet to sign the mint.')
      return
    }

    setMinting(badge.id)
    try {
      const target = await api.get<BadgeMintTarget>(
        `/api/org/${handle}/badges/${badge.id}/mint`,
      )
      if (!target.ok) {
        setError(target.error.message)
        return
      }

      const { mintBadgeAsset } = await import('../../lib/mint/badgeTransaction')
      const outcome = await mintBadgeAsset({
        config: target.value.config,
        signer,
        name: target.value.assetName,
        uri: `${window.location.origin}${target.value.metadataPath}`,
        owner: target.value.recipientWallet,
      })

      const recorded = await api.post<Badge>(
        `/api/org/${handle}/badges/${badge.id}/mint`,
        outcome,
      )
      if (!recorded.ok) {
        setError(recorded.error.message)
        return
      }
      onChanged()
    } catch (error) {
      setError(badgeMintErrorMessage(error))
    } finally {
      setMinting(null)
    }
  }

  return (
    <Panel accent="sky">
      <PanelHead
        icon={<BadgeCheck className="h-3.5 w-3.5" />}
        title="ISSUED"
        meta={`${badges.length} TOTAL`}
        accent="sky"
      />

      {/* F-095: the cluster is a fact about the mint, not a detail of the
          explorer link. Devnet gets an explicit warning because the only thing
          distinguishing its assets from mainnet ones is the network. */}
      {(cluster || canIssue) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-white/8 px-4 py-2">
          {cluster ? (
            <Chip accent={cluster === 'mainnet-beta' ? 'aqua' : 'banana'}>
              {cluster === 'mainnet-beta' ? 'MAINNET' : 'DEVNET'}
            </Chip>
          ) : (
            <Chip accent="steel">MINT NOT CONFIGURED</Chip>
          )}
          {cluster === 'devnet' && (
            <span className="font-data text-[9px] leading-relaxed text-banana-500">
              DEVNET: test SOL and test assets only. Nothing minted here has real value.
            </span>
          )}
        </div>
      )}
      {error && (
        <div className="px-4 pt-3">
          <FormError message={error} />
        </div>
      )}
      {badges.length === 0 ? (
        <p className="px-4 py-8 text-center font-data text-[11px] text-white/55">
          Nothing issued yet.
        </p>
      ) : (
        <ul className="divide-y divide-white/8">
          {badges.map((badge) => (
            <li key={badge.id} className="flex flex-wrap items-center gap-2 px-4 py-3">
              <Chip accent={KIND_ACCENT[badge.kind]}>{badge.kind}</Chip>
              <div className="min-w-0 flex-1">
                <div className="truncate font-display text-[12px] tracking-[0.12em] text-white">
                  {badge.templateName}
                </div>
                <div className="font-data text-[9px] text-white/55">
                  {badge.recipientHandle
                    ? `@${badge.recipientHandle}`
                    : shortWallet(badge.recipientWallet)}{' '}
                  · {badge.issuedAt.slice(0, 10)}
                  {badge.claimCode ? ` · code ${badge.claimCode}` : ''}
                </div>
              </div>
              <Chip accent={STATUS_ACCENT[badge.status]}>{badge.status}</Chip>
              {badge.disputeStatus === 'OPEN' && <Chip accent="pink">DISPUTED</Chip>}
              {badge.mintAddress && (
                <span title={`On-chain: ${badge.mintAddress}`}>
                  <Chip accent="lavender">ON-CHAIN</Chip>
                </span>
              )}
              {badge.claimCode && <CopyButton value={badge.claimCode} />}
              {canIssue && !badge.mintAddress && badge.status !== 'REVOKED' && (
                <button
                  type="button"
                  onClick={() => void mint(badge)}
                  disabled={minting !== null || !badge.recipientWallet}
                  title={
                    badge.recipientWallet
                      ? 'Mint this badge on-chain (the org wallet pays)'
                      : 'No recipient wallet to own the asset'
                  }
                  className="cut-sm slab p-1.5 text-white/45 transition enabled:hover:text-aqua-500 disabled:opacity-35"
                >
                  {minting === badge.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
              {canIssue && badge.status !== 'REVOKED' && (
                <button
                  type="button"
                  onClick={() => void revoke(badge.id)}
                  title="Revoke"
                  className="cut-sm slab p-1.5 text-white/45 transition hover:text-pink-500"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="border-t border-white/8 px-4 py-2.5 font-data text-[9px] text-white/45">
        Claim links live at /claim?code=… · this org is giftro.fun/{handle}
      </p>
    </Panel>
  )
}

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard denied: the code is already visible next to this button.
    }
  }

  return (
    <button
      type="button"
      onClick={() => void copy()}
      title="Copy claim code"
      className="cut-sm slab p-1.5 text-white/45 transition hover:text-aqua-500"
    >
      {copied ? <Check className="h-3.5 w-3.5 text-aqua-500" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
  )
}

/* ── Team ──────────────────────────────────────────────────────────────── */

function TeamPanel({
  handle,
  data,
  canAdmin,
  onChanged,
}: {
  handle: string
  data: { ownerId: string | null; members: OrgMember[] } | null
  canAdmin: boolean
  onChanged: () => void
}) {
  const [wallet, setWallet] = useState('')
  const [role, setRole] = useState<'ISSUER' | 'VIEWER'>('ISSUER')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (!data) {
    return (
      <Panel accent="lavender">
        <PanelHead icon={<Users className="h-3.5 w-3.5" />} title="TEAM" accent="lavender" />
        <div className="px-4 py-4">
          <SkeletonText lines={3} />
        </div>
      </Panel>
    )
  }

  const invite = async () => {
    setBusy(true)
    setError('')
    const result = await api.post<OrgMember>(`/api/org/${handle}/members`, { wallet, role })
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setWallet('')
    onChanged()
  }

  const remove = async (memberWallet: string) => {
    setError('')
    const result = await api.delete(`/api/org/${handle}/members/${memberWallet}`)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    onChanged()
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <Panel accent="lavender">
        <PanelHead
          icon={<Users className="h-3.5 w-3.5" />}
          title="TEAM"
          meta={`${data.members.length + 1} WITH ACCESS`}
          accent="lavender"
        />
        <ul className="divide-y divide-white/8">
          <li className="flex items-center gap-3 px-4 py-3">
            <Chip accent="lavender">OWNER</Chip>
            <span className="min-w-0 flex-1 truncate font-data text-[11px] text-white/70">
              {data.ownerId ?? 'unclaimed'}
            </span>
          </li>
          {data.members.map((member) => (
            <li key={member.wallet} className="flex items-center gap-3 px-4 py-3">
              <Chip accent={member.role === 'ISSUER' ? 'aqua' : 'sky'}>{member.role}</Chip>
              <span className="min-w-0 flex-1 truncate font-data text-[11px] text-white/70">
                {member.wallet}
              </span>
              {canAdmin && (
                <button
                  type="button"
                  onClick={() => void remove(member.wallet)}
                  title="Remove"
                  className="cut-sm slab p-1.5 text-white/45 transition hover:text-pink-500"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      </Panel>

      <Panel accent="aqua">
        <PanelHead icon={<Plus className="h-3.5 w-3.5" />} title="INVITE" accent="aqua" />
        <div className="space-y-4 p-4">
          {canAdmin ? (
            <>
              <Field label="WALLET">
                <TextInput value={wallet} onChange={setWallet} maxLength={44} placeholder="Solana address" />
              </Field>
              <Field label="ROLE">
                <Choice
                  options={INVITABLE_ORG_ROLES.map((value) => ({ value, label: value }))}
                  value={role}
                  onChange={setRole}
                  columns={2}
                />
              </Field>
              {error && <FormError message={error} />}
              <PrimaryButton
                onClick={() => void invite()}
                disabled={busy || wallet.trim().length === 0}
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                INVITE
              </PrimaryButton>
            </>
          ) : (
            <p className="font-data text-[11px] text-white/55">
              Only the org owner can change the team.
            </p>
          )}
        </div>
      </Panel>
    </div>
  )
}

/* ── Analytics ─────────────────────────────────────────────────────────── */

/**
 * F-074: the org's numbers from rows that already exist. Deliberately no
 * charts -- six figures and a per-template breakdown are what the data can
 * honestly say, and a graph of three days of views would imply more.
 */
function AnalyticsPanel({ analytics }: { analytics: OrgAnalytics | null }) {
  if (!analytics) {
    return (
      <Panel accent="aqua">
        <PanelHead icon={<TrendingUp className="h-3.5 w-3.5" />} title="ANALYTICS" accent="aqua" />
        <div className="px-4 py-4">
          <SkeletonText lines={3} />
        </div>
      </Panel>
    )
  }

  return (
    <div className="space-y-5">
      <Panel accent="aqua">
        <PanelHead
          icon={<TrendingUp className="h-3.5 w-3.5" />}
          title="ANALYTICS"
          meta="DERIVED FROM LIVE ROWS"
          accent="aqua"
        />
        <div className="grid grid-cols-2 gap-2 p-4 sm:grid-cols-3">
          <Stat label="TEMPLATES" value={String(analytics.templates)} accent="lavender" />
          <Stat
            label="ISSUED"
            value={String(analytics.badges.issued)}
            sub={`${analytics.badges.revoked} revoked`}
            accent="sky"
          />
          <Stat label="CLAIMED" value={String(analytics.badges.claimed)} accent="aqua" />
          <Stat label="PENDING" value={String(analytics.badges.pending)} accent="banana" />
          <Stat
            label="CHECK-INS"
            value={String(analytics.attendanceCheckins)}
            sub="event attendance"
            accent="pink"
          />
          <Stat
            label="SHEET VIEWS"
            value={String(analytics.sheetViews.last30Days)}
            sub={`${analytics.sheetViews.total} all time · 30d`}
            accent="steel"
          />
        </div>
        <p className="border-t border-white/8 px-4 py-2.5 font-data text-[9px] text-white/45">
          Views are the org sheet's own beacon, deduped per visitor per day. There is no
          per-badge view event, so none is reported.
        </p>
      </Panel>

      <Panel accent="sky">
        <PanelHead
          icon={<Trophy className="h-3.5 w-3.5" />}
          title="BY TEMPLATE"
          meta={
            analytics.truncated
              ? `FIRST ${analytics.byTemplate.length}`
              : `${analytics.byTemplate.length}`
          }
          accent="sky"
        />
        {analytics.byTemplate.length === 0 ? (
          <p className="px-4 py-8 text-center font-data text-[11px] text-white/55">
            No templates yet, so nothing to break down.
          </p>
        ) : (
          <ul className="divide-y divide-white/8">
            {analytics.byTemplate.map((template) => (
              <li key={template.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5">
                <Chip accent={KIND_ACCENT[template.kind]}>{template.kind}</Chip>
                <span className="min-w-0 flex-1 truncate font-display text-[11px] text-white">
                  {template.name}
                </span>
                <span className="shrink-0 font-data text-[9px] text-white/55">
                  {template.issued} issued · {template.claimed} claimed · {template.pending} pending
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  )
}

/* ── Audit ─────────────────────────────────────────────────────────────── */

function AuditPanel({ entries }: { entries: BadgeAuditEntry[] }) {
  return (
    <Panel accent="sky">
      <PanelHead
        icon={<ScrollText className="h-3.5 w-3.5" />}
        title="AUDIT LOG"
        meta={`${entries.length} RECENT`}
        accent="sky"
      />
      {entries.length === 0 ? (
        <p className="px-4 py-8 text-center font-data text-[11px] text-white/55">
          Nothing has happened yet.
        </p>
      ) : (
        <ul className="divide-y divide-white/8">
          {entries.map((entry) => (
            <li key={entry.id} className="flex flex-wrap items-baseline gap-2 px-4 py-2.5">
              <span className="font-display text-[10px] tracking-[0.16em] text-white/80">
                {entry.action}
              </span>
              <span className="font-data text-[9px] text-white/45">
                {entry.createdAt.replace('T', ' ').slice(0, 16)}
                {entry.actorWallet ? ` · ${shortWallet(entry.actorWallet)}` : ''}
              </span>
              {entry.detail && (
                <span className="w-full truncate font-data text-[9px] text-white/35">
                  {entry.detail}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}
