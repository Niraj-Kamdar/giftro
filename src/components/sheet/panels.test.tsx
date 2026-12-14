// The sheet's panels take everything as props and derive the rest, which is
// exactly what makes them cheap to test without a Worker or a router: render
// them with a profile and a few quests, assert what a visitor would read.

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Profile } from '../../lib/db/profile'
import type { Quest } from '../../lib/db/quest'
import { deriveProgression, pinnedQuests } from '../../lib/sheet/view'
import { expectNoA11yViolations } from '../../../test/setup/axe'
import { BadgeWall, AuraPanel, IdentityBlock, ProgressionStrip, QuestCard, QuestLog } from './panels'

const FIXED = '2026-08-01T00:00:00.000Z'

const profile: Profile = {
  id: 'p1',
  handle: 'demo-dev',
  kind: 'USER',
  displayName: 'DEMO DEV',
  title: 'BUILDER',
  bio: 'Ships small things.',
  seed: 7,
  joinedOn: '2021-03-01',
  comms: [
    { label: 'X', handle: 'demo_dev', tone: 'sky' },
    { label: 'GITHUB', handle: 'demo-dev', tone: 'lavender' },
  ],
  bannerConfig: null,
  bannerUrl: null,
  ogUrl: null,
  ownerId: null,
  mint: null,
  rev: 1,
  createdAt: FIXED,
  updatedAt: FIXED,
}

const quest = (fields: Partial<Quest> = {}): Quest => ({
  id: 'q1',
  profileId: profile.id,
  type: 'PROJECT',
  status: 'SHIPPED',
  title: 'GIFTRO',
  blurb: null,
  stack: [],
  link: null,
  datedOn: '2026-08-01',
  pinned: true,
  sort: 0,
  createdAt: FIXED,
  updatedAt: FIXED,
  ...fields,
})

afterEach(cleanup)

describe('QuestCard', () => {
  it('shows the title, state, month and Aura', () => {
    render(<QuestCard quest={quest({ status: 'IN_PROGRESS', datedOn: null })} />)

    expect(screen.getByRole('heading', { name: 'GIFTRO' })).toBeTruthy()
    expect(screen.getByText('[IN PROGRESS]')).toBeTruthy()
    expect(screen.getByText('IN FLIGHT')).toBeTruthy()
    expect(screen.getByText('+500')).toBeTruthy()
  })

  it('links a quest with a link, adding the scheme the column does not store', () => {
    render(<QuestCard quest={quest({ link: 'github.com/Niraj-Kamdar/giftro' })} />)

    const link = screen.getByRole('link')
    expect(link.getAttribute('href')).toBe('https://github.com/Niraj-Kamdar/giftro')
    expect(link.getAttribute('rel')).toBe('noreferrer noopener')
  })

  it('renders a quest without a link as plain text, not a dead anchor', () => {
    render(<QuestCard quest={quest({ link: null })} />)
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('lists the stack', () => {
    render(<QuestCard quest={quest({ stack: ['React', 'D1'] })} />)
    expect(screen.getByText('React')).toBeTruthy()
    expect(screen.getByText('D1')).toBeTruthy()
  })
})

describe('QuestLog', () => {
  it('shows the pinned quests and counts the rest', () => {
    const quests = [
      quest({ id: 'q1', title: 'PINNED', pinned: true }),
      quest({ id: 'q2', title: 'OTHER', pinned: false }),
    ]

    render(<QuestLog pinned={pinnedQuests(quests)} total={quests.length} totalXp={1000} />)

    expect(screen.getByText('PINNED')).toBeTruthy()
    expect(screen.queryByText('OTHER')).toBeNull()
    expect(screen.getByText('+1 MORE')).toBeTruthy()
    expect(screen.getByText('1 PINNED · 1,000 AURA')).toBeTruthy()
  })

  it('offers ADD QUEST only when the viewer can edit', () => {
    const { unmount } = render(<QuestLog pinned={[]} total={0} totalXp={0} />)
    expect(screen.queryByText('ADD QUEST')).toBeNull()
    unmount()

    render(<QuestLog pinned={[]} total={0} totalXp={0} editHref="/demo-dev/edit#quests" />)
    expect(screen.getByRole('link', { name: /add quest/i }).getAttribute('href')).toBe(
      '/demo-dev/edit#quests',
    )
  })

  it('explains an empty log rather than showing a blank panel', () => {
    render(<QuestLog pinned={[]} total={0} totalXp={0} />)
    expect(screen.getByText(/no quests posted yet/i)).toBeTruthy()
  })

  it('has no axe violations', async () => {
    const quests = [quest({ stack: ['React'] }), quest({ id: 'q2', type: 'CONTENT', title: 'ESSAY' })]
    const { container } = render(
      <QuestLog pinned={quests} total={3} totalXp={800} />,
    )

    await expectNoA11yViolations(container)
  })
})

describe('ProgressionStrip', () => {
  it('reads XP, level and the per-type counts off the quests', () => {
    const progression = deriveProgression([
      quest({ id: 'q1', type: 'PROJECT' }),
      quest({ id: 'q2', type: 'CONTENT' }),
    ])

    render(<ProgressionStrip progression={progression} />)

    expect(progression).toMatchObject({ totalXp: 800, level: 1, percent: 80 })
    expect(screen.getByText(/800/)).toBeTruthy()
    expect(screen.getByText('80%')).toBeTruthy()
    // Once in the panel head's meta, once under the meter.
    expect(screen.getAllByText('LVL 1')).toHaveLength(2)
    expect(screen.getByText('200 TO LVL 2')).toBeTruthy()
  })
})

describe('IdentityBlock', () => {
  it('renders the name, title, join month, bio, comms and scan plate', () => {
    render(<IdentityBlock profile={profile} progression={deriveProgression([])} url="giftro.fun/demo-dev" />)

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('DEMO DEV')
    expect(screen.getByText('BUILDER')).toBeTruthy()
    expect(screen.getByText('SINCE MAR 2021')).toBeTruthy()
    expect(screen.getByText('Ships small things.')).toBeTruthy()
    expect(screen.getByText('demo_dev')).toBeTruthy()
    expect(screen.getByText('demo-dev')).toBeTruthy()
    expect(screen.getByRole('button', { name: /copy link/i })).toBeTruthy()
  })

  it('shows the owner wallet SNS name only when one resolved', () => {
    const { rerender } = render(
      <IdentityBlock profile={profile} progression={deriveProgression([])} url="giftro.fun/demo-dev" />,
    )
    expect(screen.queryByText('demo-dev.sol')).toBeNull()

    rerender(
      <IdentityBlock
        profile={profile}
        progression={deriveProgression([])}
        url="giftro.fun/demo-dev"
        snsName="demo-dev.sol"
      />,
    )
    expect(screen.getByText('demo-dev.sol')).toBeTruthy()
  })
})

describe('AuraPanel', () => {
  it('itemises every source and marks vouches as not live', () => {
    render(<AuraPanel baseAura={700} questAura={1000} badgeAura={250} />)

    expect(screen.getByText('1,950 TOTAL')).toBeTruthy()
    expect(screen.getByText('+700')).toBeTruthy()
    expect(screen.getByText('+1,000')).toBeTruthy()
    expect(screen.getByText('+250')).toBeTruthy()
    expect(screen.getByText('NOT LIVE')).toBeTruthy()
    expect(
      screen.getByRole('link', { name: /how every number is counted/i }).getAttribute('href'),
    ).toBe('/methodology')
  })

  it('turns vouches live and adds them to the total when the ledger is loaded', () => {
    render(<AuraPanel baseAura={700} questAura={1000} badgeAura={250} vouchAura={120} />)

    expect(screen.getByText('2,070 TOTAL')).toBeTruthy()
    expect(screen.getByText('+120')).toBeTruthy()
    expect(screen.queryByText('NOT LIVE')).toBeNull()
  })

  it('shows a negative ledger movement without pretending it is zero', () => {
    render(<AuraPanel baseAura={100} vouchAura={-40} />)

    expect(screen.getByText('60 TOTAL')).toBeTruthy()
    expect(screen.getByText('-40')).toBeTruthy()
  })

  it('draws an accessible history chart when the ledger has movements', async () => {
    const { container } = render(
      <AuraPanel
        baseAura={100}
        vouchAura={10}
        history={[
          {
            id: 1,
            kind: 'VOUCH_TARGET',
            delta: 10,
            auraAfter: 10,
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ]}
      />,
    )

    expect(screen.getByRole('img', { name: /aura history: 1 movement/i })).toBeTruthy()
    await expectNoA11yViolations(container)
  })

  it('falls back to the breakdown instead of an empty chart with no history', () => {
    render(<AuraPanel baseAura={100} vouchAura={0} />)

    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByText('LINKED ACCOUNTS')).toBeTruthy()
    expect(screen.getByText('100 TOTAL')).toBeTruthy()
  })
})

describe('BadgeWall', () => {
  it('renders the empty state and names the three badge kinds', () => {
    render(<BadgeWall />)

    expect(screen.getByText('MEMBERSHIP')).toBeTruthy()
    expect(screen.getByText('ATTENDANCE')).toBeTruthy()
    expect(screen.getByText('AWARD')).toBeTruthy()
    expect(screen.getByText(/nothing issued yet/i)).toBeTruthy()
  })
})
