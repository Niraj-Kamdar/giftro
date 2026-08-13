import { describe, expect, it } from 'vitest'
import type { Quest } from '../../src/lib/db/quest'
import { MAX_COMMS } from '../../src/lib/validation/profile'
import {
  avatarSeed,
  commHref,
  commIcon,
  COMM_PRESETS,
  deriveProgression,
  formatMonth,
  linkLabel,
  PINNED_LIMIT,
  pinnedQuests,
  profileEtag,
  profileUrl,
  questDateLabel,
  questHref,
  questXp,
  statusLabel,
  XP_PER_LEVEL,
} from '../../src/lib/sheet/view'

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

describe('deriveProgression', () => {
  it('reports level 1 and no XP for an empty sheet', () => {
    const progression = deriveProgression([])

    expect(progression.totalXp).toBe(0)
    expect(progression.level).toBe(1)
    expect(progression.percent).toBe(0)
    expect(progression.toNext).toBe(XP_PER_LEVEL)
  })

  it('rates projects above content', () => {
    expect(questXp(quest({ type: 'PROJECT' }))).toBe(500)
    expect(questXp(quest({ type: 'CONTENT' }))).toBe(300)
  })

  it('levels up once total XP crosses the threshold', () => {
    const twoProjects = deriveProgression([
      quest({ type: 'PROJECT' }),
      quest({ type: 'PROJECT' }),
    ])

    expect(twoProjects.totalXp).toBe(1000)
    expect(twoProjects.level).toBe(2)
    expect(twoProjects.percent).toBe(0)
    expect(twoProjects.toNext).toBe(1000)
  })

  it('measures the bar against the current level, not the total', () => {
    // 1500 XP is halfway through level 2, not 150% of level 1.
    const progression = deriveProgression([
      quest({ type: 'PROJECT' }),
      quest({ type: 'PROJECT' }),
      quest({ type: 'PROJECT' }),
    ])

    expect(progression.level).toBe(2)
    expect(progression.xpFloor).toBe(1000)
    expect(progression.xpCeil).toBe(2000)
    expect(progression.fraction).toBe(0.5)
    expect(progression.percent).toBe(50)
  })

  it('counts unpinned quests too — pinning is curation, not scoring', () => {
    const withHidden = deriveProgression([
      quest({ type: 'PROJECT', pinned: true }),
      quest({ type: 'PROJECT', pinned: false }),
    ])

    expect(withHidden.totalXp).toBe(1000)
    expect(withHidden.projects).toBe(2)
  })

  it('splits the quest counts by type', () => {
    const progression = deriveProgression([
      quest({ type: 'PROJECT' }),
      quest({ type: 'CONTENT' }),
      quest({ type: 'CONTENT' }),
    ])

    expect(progression.projects).toBe(1)
    expect(progression.content).toBe(2)
  })
})

describe('pinnedQuests', () => {
  it('keeps only pinned quests, in the order given', () => {
    const quests = [
      quest({ id: 'a', pinned: true }),
      quest({ id: 'b', pinned: false }),
      quest({ id: 'c', pinned: true }),
    ]

    expect(pinnedQuests(quests).map((q) => q.id)).toEqual(['a', 'c'])
  })

  it('caps the sheet at PINNED_LIMIT however many are pinned', () => {
    const quests = Array.from({ length: PINNED_LIMIT + 3 }, (_, i) =>
      quest({ id: `q${i}`, pinned: true }),
    )

    expect(pinnedQuests(quests)).toHaveLength(PINNED_LIMIT)
  })
})

describe('formatMonth', () => {
  it('renders a stored date as month and year', () => {
    expect(formatMonth('2021-03-14')).toBe('MAR 2021')
  })

  it('does not shift the month across a timezone boundary', () => {
    // The bug this guards: `new Date('2021-03-01')` is UTC midnight, which is
    // February for anyone west of Greenwich.
    expect(formatMonth('2021-03-01')).toBe('MAR 2021')
    expect(formatMonth('2021-01-01')).toBe('JAN 2021')
    expect(formatMonth('2021-12-31')).toBe('DEC 2021')
  })

  it('returns null for absent or unparseable dates', () => {
    expect(formatMonth(null)).toBeNull()
    expect(formatMonth('')).toBeNull()
    expect(formatMonth('2021-03')).toBeNull()
    expect(formatMonth('not-a-date')).toBeNull()
    expect(formatMonth('2021-13-01')).toBeNull()
  })
})

describe('statusLabel', () => {
  it('unpacks the underscored column value for display', () => {
    expect(statusLabel('IN_PROGRESS')).toBe('IN PROGRESS')
  })

  it('leaves the single-word statuses alone', () => {
    expect(statusLabel('LIVE')).toBe('LIVE')
    expect(statusLabel('SHIPPED')).toBe('SHIPPED')
  })
})

describe('questDateLabel', () => {
  it('prefers the stored date', () => {
    expect(questDateLabel(quest({ datedOn: '2025-03-01', status: 'SHIPPED' }))).toBe('MAR 2025')
  })

  it('calls an undated in-progress quest in flight', () => {
    expect(questDateLabel(quest({ datedOn: null, status: 'IN_PROGRESS' }))).toBe('IN FLIGHT')
  })

  it('says nothing about an undated quest that is not in progress', () => {
    expect(questDateLabel(quest({ datedOn: null, status: 'SHIPPED' }))).toBe('')
  })

  it('does not override a date just because the quest is in progress', () => {
    expect(questDateLabel(quest({ datedOn: '2026-08-01', status: 'IN_PROGRESS' }))).toBe('AUG 2026')
  })
})

describe('questHref', () => {
  it('adds the scheme the column deliberately does not store', () => {
    expect(questHref('github.com/Niraj-Kamdar/giftro')).toBe(
      'https://github.com/Niraj-Kamdar/giftro',
    )
  })

  it('leaves an explicit web scheme intact', () => {
    expect(questHref('https://niraj.dev')).toBe('https://niraj.dev')
    expect(questHref('http://niraj.dev')).toBe('http://niraj.dev')
  })

  it('returns null when there is no link', () => {
    expect(questHref(null)).toBeNull()
    expect(questHref('')).toBeNull()
  })

  it('defuses a stored javascript: payload by prefixing it', () => {
    // Validation rejects these on write, so this only matters for rows that
    // predate it — but the result must never reach an href as-is.
    const href = questHref('javascript:alert(1)')

    expect(href).toBe('https://javascript:alert(1)')
    expect(href?.startsWith('https://')).toBe(true)
  })
})

describe('linkLabel', () => {
  it('reduces a link to its host', () => {
    expect(linkLabel('github.com/Niraj-Kamdar/giftro')).toBe('github.com')
    expect(linkLabel('https://niraj.dev/wasm-without-the-hype')).toBe('niraj.dev')
  })

  it('is empty when there is no link', () => {
    expect(linkLabel(null)).toBe('')
  })
})

describe('commHref', () => {
  it('rebuilds the URL from the label, since the column stores a bare handle', () => {
    expect(commHref({ label: 'GITHUB', handle: 'Niraj-Kamdar' })).toBe(
      'https://github.com/Niraj-Kamdar',
    )
    expect(commHref({ label: 'X', handle: '0xkniraj' })).toBe('https://x.com/0xkniraj')
    expect(commHref({ label: 'TELEGRAM', handle: 'kniraj' })).toBe('https://t.me/kniraj')
  })

  it('matches the label case-insensitively and tolerates a leading @', () => {
    expect(commHref({ label: 'github', handle: '@Niraj-Kamdar' })).toBe(
      'https://github.com/Niraj-Kamdar',
    )
  })

  it('makes mail a mailto', () => {
    expect(commHref({ label: 'MAIL', handle: 'gm@niraj.dev' })).toBe('mailto:gm@niraj.dev')
  })

  it('links a bare domain under an unrecognised label', () => {
    expect(commHref({ label: 'SITE', handle: 'niraj.dev' })).toBe('https://niraj.dev')
  })

  it('refuses to invent a resolver for on-chain names', () => {
    // SNS and ENS resolve on-chain and have no canonical web page. Guessing one
    // would point our users at a third party we did not choose.
    expect(commHref({ label: 'SNS', handle: 'niraj.sol' })).toBeNull()
    expect(commHref({ label: 'ENS', handle: 'niraj.eth' })).toBeNull()
  })

  it('leaves a handle that is already a URL alone', () => {
    expect(commHref({ label: 'SITE', handle: 'https://niraj.dev/about' })).toBe(
      'https://niraj.dev/about',
    )
  })

  it('renders as text when there is nothing addressable', () => {
    expect(commHref({ label: 'DISCORD', handle: 'someuser' })).toBeNull()
    expect(commHref({ label: 'SITE', handle: '   ' })).toBeNull()
  })
})

describe('avatarSeed', () => {
  it('uses the stored seed when there is one', () => {
    expect(avatarSeed({ seed: 7231, handle: 'niraj' })).toBe(7231)
  })

  it('falls back to a stable hash of the handle', () => {
    const first = avatarSeed({ seed: null, handle: 'niraj' })
    const second = avatarSeed({ seed: null, handle: 'niraj' })

    expect(first).toBe(second)
    expect(Number.isInteger(first)).toBe(true)
    expect(first).toBeGreaterThanOrEqual(0)
  })

  it('gives different handles different portraits', () => {
    expect(avatarSeed({ seed: null, handle: 'niraj' })).not.toBe(
      avatarSeed({ seed: null, handle: 'superteam-th' }),
    )
  })

  it('honours a stored seed of 0 rather than treating it as absent', () => {
    expect(avatarSeed({ seed: 0, handle: 'niraj' })).toBe(0)
  })
})

describe('profileUrl', () => {
  it('builds the shareable URL the QR code encodes', () => {
    expect(profileUrl('niraj')).toBe('giftro.dev/niraj')
  })
})

describe('commIcon', () => {
  it('resolves the mark from the label, ignoring a stale stored component name', () => {
    // Rows written before the brand marks existed carry `Github` / `Twitter` /
    // `Send`. Those components are gone; the label still says what to draw.
    expect(commIcon({ label: 'GITHUB', icon: 'Github' })).toBe('GithubMark')
    expect(commIcon({ label: 'X', icon: 'Twitter' })).toBe('XMark')
    expect(commIcon({ label: 'TELEGRAM', icon: 'Send' })).toBe('TelegramMark')
  })

  it('gives YouTube and LinkedIn their own marks rather than a globe', () => {
    expect(commIcon({ label: 'YOUTUBE' })).toBe('YoutubeMark')
    expect(commIcon({ label: 'LINKEDIN' })).toBe('LinkedinMark')
  })

  it('covers the networks added for reach outside crypto', () => {
    expect(commIcon({ label: 'FACEBOOK' })).toBe('FacebookMark')
    expect(commIcon({ label: 'TIKTOK' })).toBe('TiktokMark')
  })

  it('falls back to the stored icon, then a globe, for an unknown label', () => {
    expect(commIcon({ label: 'MASTODON', icon: 'Globe' })).toBe('Globe')
    expect(commIcon({ label: 'MASTODON' })).toBe('Globe')
  })

  it('matches labels case-insensitively, as commHref does', () => {
    expect(commIcon({ label: 'github' })).toBe('GithubMark')
  })
})

describe('COMM_PRESETS', () => {
  it('leads with the networks that carry weight in crypto', () => {
    expect(COMM_PRESETS.slice(0, 3).map((preset) => preset.label)).toEqual([
      'X',
      'TELEGRAM',
      'GITHUB',
    ])
  })

  it('gives every preset a URL rule, so none renders as a dead chip', () => {
    // Probed with each preset's own placeholder, since that is the shape the
    // form asks for — SITE resolves a bare domain, not a bare word.
    // SNS and ENS resolve on-chain and are meant to stay text.
    const textOnly = new Set(['SNS', 'ENS'])
    const unresolvable = COMM_PRESETS.filter(
      (preset) =>
        !textOnly.has(preset.label) &&
        commHref({ label: preset.label, handle: preset.placeholder }) === null,
    ).map((preset) => preset.label)

    expect(unresolvable).toEqual([])
  })

  it('has a mark for every preset — none silently falls back to a globe', () => {
    const globes = COMM_PRESETS.filter(
      (preset) => preset.label !== 'SITE' && commIcon(preset) === 'Globe',
    ).map((preset) => preset.label)

    expect(globes).toEqual([])
  })

  it('fits inside MAX_COMMS, so every row the form shows can be saved', () => {
    expect(COMM_PRESETS.length).toBeLessThanOrEqual(MAX_COMMS)
  })
})

describe('profileEtag', () => {
  it('is weak, because equal revs mean equal meaning, not equal bytes', () => {
    expect(profileEtag({ handle: 'niraj', rev: 7 })).toBe('W/"niraj-7"')
  })

  it('changes when rev moves, which is what ends a 304 streak after an edit', () => {
    expect(profileEtag({ handle: 'niraj', rev: 7 })).not.toBe(
      profileEtag({ handle: 'niraj', rev: 8 }),
    )
  })

  it('separates two profiles sitting at the same rev', () => {
    expect(profileEtag({ handle: 'niraj', rev: 1 })).not.toBe(
      profileEtag({ handle: 'ploy', rev: 1 }),
    )
  })
})
