// F-009 / F-011: what the public sheet excludes, and F-010: the ordering that
// survives the round trip.

import { describe, expect, it } from 'vitest'
import type { Quest } from '../../src/lib/db/quest'
import {
  hasPendingPublish,
  isQuestPublic,
  pendingPublishAt,
  publicQuests,
  reorderQuests,
} from '../../src/lib/sheet/view'

const NOW = Date.parse('2026-12-13T12:00:00Z')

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

describe('isQuestPublic', () => {
  it('shows an ordinary quest, including one from before the columns existed', () => {
    expect(isQuestPublic(quest(), NOW)).toBe(true)
    expect(isQuestPublic({}, NOW)).toBe(true)
  })

  it('hides a draft whatever its visibility', () => {
    expect(isQuestPublic(quest({ draft: true }), NOW)).toBe(false)
    expect(isQuestPublic(quest({ draft: true, visibility: 'PUBLIC' }), NOW)).toBe(false)
  })

  it('hides an unlisted quest even when it is published', () => {
    expect(isQuestPublic(quest({ visibility: 'UNLISTED', draft: false }), NOW)).toBe(false)
  })

  it('hides a scheduled quest until its time, then shows it', () => {
    const later = quest({ publishAt: '2026-12-14T00:00:00.000Z' })
    expect(isQuestPublic(later, NOW)).toBe(false)

    const past = quest({ publishAt: '2026-12-12T00:00:00.000Z' })
    expect(isQuestPublic(past, NOW)).toBe(true)
  })

  it('treats an unparseable publish time as "not yet"', () => {
    expect(isQuestPublic(quest({ publishAt: 'someday' }), NOW)).toBe(false)
  })
})

describe('publicQuests', () => {
  it('keeps order and drops every hidden reason', () => {
    const quests = [
      quest({ id: 'a' }),
      quest({ id: 'b', draft: true }),
      quest({ id: 'c', visibility: 'UNLISTED' }),
      quest({ id: 'd', publishAt: '2027-01-01T00:00:00.000Z' }),
      quest({ id: 'e' }),
    ]
    expect(publicQuests(quests, NOW).map((entry) => entry.id)).toEqual(['a', 'e'])
  })
})

describe('hasPendingPublish', () => {
  it('is true only for a public future quest', () => {
    expect(hasPendingPublish([quest()], NOW)).toBe(false)
    expect(hasPendingPublish([quest({ publishAt: '2027-01-01T00:00:00.000Z' })], NOW)).toBe(true)
    // A draft or unlisted future quest is not going to appear by itself.
    expect(
      hasPendingPublish([quest({ draft: true, publishAt: '2027-01-01T00:00:00.000Z' })], NOW),
    ).toBe(false)
    expect(
      hasPendingPublish(
        [quest({ visibility: 'UNLISTED', publishAt: '2027-01-01T00:00:00.000Z' })],
        NOW,
      ),
    ).toBe(false)
  })
})

describe('pendingPublishAt', () => {
  it('is the earliest future boundary, so the ETag changes exactly once per schedule', () => {
    expect(pendingPublishAt([quest()], NOW)).toBeNull()
    expect(
      pendingPublishAt(
        [
          quest({ publishAt: '2027-03-01T00:00:00.000Z' }),
          quest({ publishAt: '2027-01-01T00:00:00.000Z' }),
          // Already published: not a boundary any more.
          quest({ publishAt: '2026-01-01T00:00:00.000Z' }),
        ],
        NOW,
      ),
    ).toBe(Date.parse('2027-01-01T00:00:00.000Z'))
  })
})

describe('reorderQuests', () => {
  const quests = ['a', 'b', 'c'].map((id) => quest({ id }))

  it('moves an entry and keeps the rest in order', () => {
    expect(reorderQuests(quests, 0, 2).map((entry) => entry.id)).toEqual(['b', 'c', 'a'])
    expect(reorderQuests(quests, 2, 0).map((entry) => entry.id)).toEqual(['c', 'a', 'b'])
  })

  it('is a no-op for the same index or one out of range', () => {
    expect(reorderQuests(quests, 1, 1).map((entry) => entry.id)).toEqual(['a', 'b', 'c'])
    expect(reorderQuests(quests, -1, 1).map((entry) => entry.id)).toEqual(['a', 'b', 'c'])
    expect(reorderQuests(quests, 0, 9).map((entry) => entry.id)).toEqual(['a', 'b', 'c'])
  })

  it('does not mutate its input', () => {
    reorderQuests(quests, 0, 2)
    expect(quests.map((entry) => entry.id)).toEqual(['a', 'b', 'c'])
  })
})
