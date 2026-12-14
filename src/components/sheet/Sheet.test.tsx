// X-108: the whole sheet composed, not just its panels.
//
// panels.test.tsx already covers each panel in isolation. What only this test
// can catch is the wiring between them: which panels a layout places and in
// what order, and what changes when the viewer is the owner, a visitor, or the
// editor's preview. The banner canvas is mocked because jsdom has no canvas at
// all -- its sizing maths is tested in banner-canvas.test.ts.

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BadgeOnSheet } from '../../lib/db/badge'
import type { EndorsementOnSheet } from '../../lib/db/endorsement'
import type { Profile } from '../../lib/db/profile'
import type { Quest } from '../../lib/db/quest'
import { clearSession, refreshSession } from '../../hooks/useSession'

vi.mock('../../hooks/useBannerCanvas', () => ({
  useBannerCanvas: () => ({
    canvasRef: { current: null },
    isPlaying: false,
    play: () => {},
    pause: () => {},
    durationMs: 1200,
    width: 800,
    height: 200,
  }),
}))

import { Sheet } from './Sheet'

const FIXED = '2026-08-01T00:00:00.000Z'
const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

const profile = (overrides: Partial<Profile> = {}): Profile => ({
  id: 'p1',
  handle: 'demo-dev',
  kind: 'USER',
  displayName: 'DEMO DEV',
  title: 'BUILDER',
  bio: 'Ships small things.',
  seed: 7,
  joinedOn: '2021-03-01',
  comms: [{ label: 'X', handle: 'demo_dev', tone: 'sky' }],
  bannerConfig: null,
  bannerUrl: null,
  ogUrl: null,
  ownerId: WALLET,
  mint: null,
  rev: 1,
  createdAt: FIXED,
  updatedAt: FIXED,
  ...overrides,
})

const quest = (fields: Partial<Quest> = {}): Quest => ({
  id: 'q1',
  profileId: 'p1',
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

const badge: BadgeOnSheet = {
  id: 'b1',
  kind: 'MEMBERSHIP',
  name: 'CORE CONTRIBUTOR',
  issuerHandle: 'superteam-th',
  issuerVerified: true,
  issuedAt: FIXED,
}

const endorsement: EndorsementOnSheet = {
  id: 'e1',
  body: 'Ships the whole thing, tests included.',
  createdAt: FIXED,
  endorserProfileId: 'p2',
  endorserHandle: 'ploy',
  endorserDisplayName: 'PLOY',
  endorserTitle: 'DESIGNER',
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

let session: { address: string | null; profile: Profile | null } = {
  address: null,
  profile: null,
}

beforeEach(() => {
  clearSession()
  session = { address: null, profile: null }

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/api/auth/session')) return json(session)
      // The owner's sheet reconciles a mint once on mount; a miss is normal.
      if (url.includes('/api/mint/')) return json({ error: { code: 'NOT_FOUND' } }, 404)
      return json({})
    }),
  )

  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function signInAsOwner() {
  session = { address: WALLET, profile: profile() }
  await refreshSession()
}

describe('Sheet', () => {
  it('renders the public sheet for a signed-out visitor', () => {
    render(
      <Sheet
        profile={profile()}
        quests={[quest()]}
        badges={[badge]}
        endorsements={[endorsement]}
      />,
    )

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('DEMO DEV')
    expect(screen.getByRole('heading', { name: 'GIFTRO' })).toBeTruthy()
    expect(screen.getByText('CORE CONTRIBUTOR')).toBeTruthy()
    expect(screen.getByText('Ships the whole thing, tests included.')).toBeTruthy()

    // A visitor is not offered the owner's tools.
    expect(screen.queryByText('EDIT GIFTRO')).toBeNull()
    expect(screen.queryByText('MINT THIS GIFTRO')).toBeNull()
    expect(screen.getByText('NOT MINTED')).toBeTruthy()
  })

  it('gives the owner edit affordances and the mint callout', async () => {
    await signInAsOwner()

    render(<Sheet profile={profile()} quests={[quest()]} />)

    expect(screen.getByText('EDIT GIFTRO')).toBeTruthy()
    expect(screen.getByText('MINT THIS GIFTRO')).toBeTruthy()
    expect(screen.getByRole('link', { name: /add quest/i }).getAttribute('href')).toBe(
      '/demo-dev/edit#quests',
    )
  })

  it('hides owner affordances in visitor preview even when the wallet owns it', async () => {
    await signInAsOwner()

    render(<Sheet profile={profile()} quests={[quest()]} visitor />)

    expect(screen.queryByText('EDIT GIFTRO')).toBeNull()
    expect(screen.queryByText('MINT THIS GIFTRO')).toBeNull()
  })

  it('drops the site chrome in preview but keeps the sheet', () => {
    const { container } = render(<Sheet profile={profile()} quests={[quest()]} preview />)

    expect(screen.queryByText('FORGED WITH GIFTRO')).toBeNull()
    expect(container.querySelector('header')).toBeNull()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('DEMO DEV')
  })

  it('orders panels by the stored layout', () => {
    const { container, unmount } = render(<Sheet profile={profile()} quests={[quest()]} />)
    const order = (text: string) => container.textContent!.indexOf(text)
    expect(order('PROGRESSION')).toBeLessThan(order('QUEST LOG'))
    unmount()

    const showcase = render(
      <Sheet
        profile={profile({ appearance: { layout: 'showcase', theme: 'violet' } })}
        quests={[quest()]}
      />,
    )
    const showcaseOrder = (text: string) => showcase.container.textContent!.indexOf(text)
    expect(showcaseOrder('QUEST LOG')).toBeLessThan(showcaseOrder('PROGRESSION'))
    expect(
      showcase.container.querySelector('[data-sheet-theme]')?.getAttribute('data-sheet-theme'),
    ).toBe('violet')
  })

  it('marks a minted profile instead of offering the mint', () => {
    render(
      <Sheet
        profile={profile({
          mint: {
            asset: 'Asset111',
            signature: 'sig',
            mintedAt: FIXED,
            donationLamports: 0,
            donationCents: 0,
          },
        })}
        quests={[]}
      />,
    )

    expect(screen.queryByText('MINT THIS GIFTRO')).toBeNull()
    expect(screen.getByText('MINTED')).toBeTruthy()
  })

  it('shows a free-form section when the profile has one', () => {
    render(
      <Sheet
        profile={profile({
          sections: [
            {
              title: 'NOW',
              body: 'Building **Giftro**.',
              links: [{ label: 'GitHub', url: 'https://github.com/x' }],
              mediaUrl: null,
            },
          ],
        })}
        quests={[]}
      />,
    )

    expect(screen.getByText('NOW')).toBeTruthy()
    expect(screen.getByText('GitHub')).toBeTruthy()
  })
})
