// The /admin shell — three sections behind tabs, mounted once as the page's
// sole client:only island. OrgQueue keeps its SSR-fetched rows as a prop; the
// other two tabs fetch their own data once selected.

import { useState } from 'react'
import { BlogPosts } from './BlogPosts'
import { OrgQueue } from './OrgQueue'
import { ProfileGrid } from './ProfileGrid'
import { StatsOverview } from './StatsOverview'
import type { OrgRequest } from '../../lib/db/orgRequest'

type Tab = 'ORG QUEUE' | 'PROFILES' | 'OVERVIEW' | 'BLOGS'

const TABS: readonly Tab[] = ['ORG QUEUE', 'PROFILES', 'OVERVIEW', 'BLOGS']

export function AdminDashboard({ requests }: { requests: OrgRequest[] }) {
  const [tab, setTab] = useState<Tab>('ORG QUEUE')

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-1.5">
        {TABS.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setTab(option)}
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
      {tab === 'PROFILES' && <ProfileGrid />}
      {tab === 'OVERVIEW' && <StatsOverview />}
      {tab === 'BLOGS' && <BlogPosts />}
    </div>
  )
}
