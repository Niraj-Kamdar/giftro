import { describe, expect, it } from 'vitest'
import type { Quest } from '../../src/lib/db/quest'
import type { Profile } from '../../src/lib/db/profile'
import { ogCard, OG_HEIGHT, OG_WIDTH, type OgElement } from '../../src/lib/sheet/ogCard'

function profile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: 'p1',
    handle: 'niraj',
    kind: 'USER',
    displayName: 'NIRAJ KAMDAR',
    title: null,
    bio: null,
    seed: 42,
    joinedOn: '2021-03-01',
    comms: [],
    bannerConfig: null,
    bannerUrl: null,
    ogUrl: null,
    ownerId: null,
    mint: null,
    rev: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function quest(overrides: Partial<Quest> = {}): Quest {
  return {
    id: 'q1',
    profileId: 'p1',
    type: 'PROJECT',
    status: 'SHIPPED',
    title: 'A QUEST',
    blurb: null,
    stack: [],
    link: null,
    datedOn: null,
    pinned: false,
    sort: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

/** Depth-first flatten so assertions can search the whole tree by text. */
function texts(node: OgElement | null | undefined): string[] {
  if (!node) return []
  const children = node.props.children
  if (typeof children === 'string') return [children]
  if (Array.isArray(children)) return children.flatMap(texts)
  return texts(children as OgElement | null)
}

describe('ogCard', () => {
  it('is a 1200x630 root element', () => {
    const card = ogCard(profile(), [])
    expect(card.type).toBe('div')
    expect(card.props.style).toMatchObject({ width: OG_WIDTH, height: OG_HEIGHT })
  })

  it('renders the display name, handle and progression', () => {
    const card = ogCard(profile({ displayName: 'NIRAJ KAMDAR' }), [quest(), quest({ id: 'q2' })])
    const all = texts(card)

    expect(all).toContain('NIRAJ KAMDAR')
    expect(all).toContain('giftro.fun/niraj')
    expect(all).toContain('LV 2')
    expect(all).toContain('1000 AURA')
  })

  it('omits title and bio when unset, and includes them when present', () => {
    const bare = texts(ogCard(profile(), []))
    expect(bare.some((text) => text.includes('BUILDER'))).toBe(false)

    const filled = texts(
      ogCard(profile({ title: 'builder', bio: 'Ships things on Solana.' }), []),
    )
    expect(filled).toContain('BUILDER')
    expect(filled).toContain('Ships things on Solana.')
  })

  it('truncates a long bio rather than overflowing the card', () => {
    const long = 'a '.repeat(200).trim()
    const card = ogCard(profile({ bio: long }), [])
    const bioText = texts(card).find((text) => text.startsWith('a a'))

    expect(bioText).toBeDefined()
    expect(bioText!.length).toBeLessThan(long.length)
    expect(bioText!.endsWith('…')).toBe(true)
  })

  it('lists only the pinned comm handles', () => {
    const card = ogCard(
      profile({
        comms: [
          { label: 'X', handle: 'niraj', pinned: true },
          { label: 'GitHub', handle: 'niraj-gh' },
        ],
      }),
      [],
    )

    expect(texts(card)).toContain('niraj')
    expect(texts(card)).not.toContain('niraj-gh')
  })
})
