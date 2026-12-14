// The /admin shell -- one section per tab, mounted once as the page's sole
// client:only island. OrgQueue keeps its SSR-fetched rows as a prop; the other
// tabs fetch their own data once selected.
//
// ProfileGrid is the one tab that pulls in AG Grid (~200 kB gzipped on its
// own), and the first tab is the org queue, so a static import would make
// every admin visit pay for a table most never open. React.lazy keeps the
// import in a chunk of its own: it is only requested when the PROFILES tab
// first renders, and Suspense covers the moment the chunk is in flight.

import { lazy, Suspense, useEffect, useState } from 'react'
import { BlogPosts } from './BlogPosts'
import { Invites } from './Invites'
import { PartnerRequests } from './PartnerRequests'
import { OrgQueue } from './OrgQueue'
import { StatsOverview } from './StatsOverview'
import { ModerationQueue } from './ModerationQueue'
import { AuditLog } from './AuditLog'
import { VouchCycle } from './VouchCycle'
import { BadgeDisputes } from './BadgeDisputes'
import { TrustReview } from './TrustReview'
import { Newsletter } from './Newsletter'
import { MailQueue } from './MailQueue'
import { GrowthAdmin } from '../growth/GrowthAdmin'
import { OrgVerification } from '../org/OrgVerification'
import type { OrgRequest } from '../../lib/db/orgRequest'

const ProfileGrid = lazy(() =>
  import('./ProfileGrid').then((module) => ({ default: module.ProfileGrid })),
)

type Tab =
  | 'ORG QUEUE'
  | 'PROFILES'
  | 'OVERVIEW'
  | 'BLOGS'
  | 'ORGS'
  | 'MODERATION'
  | 'TRUST'
  | 'DISPUTES'
  | 'VOUCH'
  | 'GROWTH'
  | 'INVITES'
  | 'PARTNERS'
  | 'NEWSLETTER'
  | 'MAIL QUEUE'
  | 'AUDIT'

const TABS: readonly Tab[] = [
  'ORG QUEUE',
  'PROFILES',
  'OVERVIEW',
  'BLOGS',
  'ORGS',
  'MODERATION',
  'TRUST',
  'DISPUTES',
  'VOUCH',
  'GROWTH',
  'INVITES',
  'PARTNERS',
  'NEWSLETTER',
  'MAIL QUEUE',
  'AUDIT',
]

/**
 * The tab's URL spelling. The hash, not a query parameter, because the admin
 * page is behind Cloudflare Access: a fragment is never sent to the server, so
 * it changes nothing about the request the gate inspects, and back/forward
 * work for free through the browser's own hash history.
 */
const TAB_SLUGS: Record<Tab, string> = {
  'ORG QUEUE': 'org-queue',
  PROFILES: 'profiles',
  OVERVIEW: 'overview',
  BLOGS: 'blogs',
  ORGS: 'orgs',
  MODERATION: 'moderation',
  TRUST: 'trust',
  DISPUTES: 'disputes',
  VOUCH: 'vouch',
  GROWTH: 'growth',
  INVITES: 'invites',
  PARTNERS: 'partners',
  NEWSLETTER: 'newsletter',
  'MAIL QUEUE': 'mail-queue',
  AUDIT: 'audit',
}

/** `#overview` → OVERVIEW; unknown or empty → null (the default tab). */
function tabFromHash(hash: string): Tab | null {
  const slug = hash.replace(/^#/, '').toLowerCase()
  return TABS.find((tab) => TAB_SLUGS[tab] === slug) ?? null
}

/** client:only, but keep the guard so a stray SSR render still returns the default. */
function tabFromLocation(): Tab {
  if (typeof window === 'undefined') return TABS[0]
  return tabFromHash(window.location.hash) ?? TABS[0]
}

export function AdminDashboard({ requests }: { requests: OrgRequest[] }) {
  const [tab, setTab] = useState<Tab>(tabFromLocation)

  // Back/forward and a hand-edited hash both land here; the click handler sets
  // the state first so the tab switches without waiting for the event.
  // pushState entries fire popstate, a typed hash fires hashchange, so both.
  useEffect(() => {
    const sync = () => setTab(tabFromLocation())
    window.addEventListener('hashchange', sync)
    window.addEventListener('popstate', sync)
    return () => {
      window.removeEventListener('hashchange', sync)
      window.removeEventListener('popstate', sync)
    }
  }, [])

  const select = (option: Tab) => {
    setTab(option)
    const hash = `#${TAB_SLUGS[option]}`
    if (window.location.hash !== hash) window.history.pushState(null, '', hash)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-1.5">
        {TABS.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => select(option)}
            aria-pressed={tab === option}
            className={`cut-sm border px-3 py-1.5 font-display text-[10px] tracking-[0.18em] transition ${
              tab === option
                ? 'border-aqua-500/45 bg-aqua-500/12 text-aqua-500'
                : 'border-white/10 bg-black/30 text-white/45 hover:text-white/75'
            }`}
          >
            {option}
          </button>
        ))}
      </div>

      {tab === 'ORG QUEUE' && <OrgQueue requests={requests} />}
      {tab === 'PROFILES' && (
        <Suspense fallback={<TabLoading label="PROFILES" />}>
          <ProfileGrid />
        </Suspense>
      )}
      {tab === 'OVERVIEW' && <StatsOverview />}
      {tab === 'BLOGS' && <BlogPosts />}
      {tab === 'ORGS' && <OrgVerification />}
      {tab === 'MODERATION' && <ModerationQueue />}
      {tab === 'TRUST' && <TrustReview />}
      {tab === 'DISPUTES' && <BadgeDisputes />}
      {tab === 'VOUCH' && <VouchCycle />}
      {tab === 'GROWTH' && <GrowthAdmin />}
      {tab === 'INVITES' && <Invites />}
      {tab === 'PARTNERS' && <PartnerRequests />}
      {tab === 'NEWSLETTER' && <Newsletter />}
      {tab === 'MAIL QUEUE' && <MailQueue />}
      {tab === 'AUDIT' && <AuditLog />}
    </div>
  )
}

/** Matches the grid's own height so opening the tab does not jump the page. */
function TabLoading({ label }: { label: string }) {
  return (
    <div className="cut-sm slab flex h-[560px] items-center justify-center font-data text-[11px] tracking-[0.2em] text-white/35">
      LOADING {label}…
    </div>
  )
}
