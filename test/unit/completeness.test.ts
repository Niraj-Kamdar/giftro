// F-013: the meter is a sum of facts, and the next action is the heaviest one
// missing. These tests pin both, because "percent" and "what to do next" are
// the only two things the UI shows.

import { describe, expect, it } from 'vitest'
import { deriveCompleteness, type CompletenessInput } from '../../src/lib/sheet/completeness'

const EMPTY: CompletenessInput = {
  displayName: '',
  title: null,
  bio: null,
  commCount: 0,
  skillCount: 0,
  questCount: 0,
  hasAvatar: false,
  sectionCount: 0,
  availability: null,
}

const FULL: CompletenessInput = {
  displayName: 'NIRAJ',
  title: 'BUILDER',
  bio: 'Ships small things.',
  commCount: 2,
  skillCount: 3,
  questCount: 1,
  hasAvatar: true,
  sectionCount: 1,
  availability: 'OPEN_TO_COLLAB',
}

describe('deriveCompleteness', () => {
  it('scores an empty sheet at zero and a full one at 100', () => {
    expect(deriveCompleteness(EMPTY).percent).toBe(0)
    expect(deriveCompleteness(FULL).percent).toBe(100)
  })

  it('sums the done weights, so the bar and the list cannot disagree', () => {
    const result = deriveCompleteness({ ...EMPTY, displayName: 'NIRAJ', bio: 'hi' })
    const sum = result.checks.reduce((total, check) => total + (check.done ? check.weight : 0), 0)
    expect(result.percent).toBe(sum)
    expect(result.percent).toBe(30)
  })

  it('offers the heaviest missing item next, not the first', () => {
    // Bio and quests both weigh 20; bio is declared first, so it wins the tie.
    expect(deriveCompleteness({ ...EMPTY, displayName: 'NIRAJ' }).next).toEqual({
      id: 'bio',
      label: 'Write a one-line bio',
      tab: 'identity',
    })

    // With the bio written, the next 20 is the quest.
    expect(
      deriveCompleteness({ ...EMPTY, displayName: 'NIRAJ', bio: 'hi' }).next?.id,
    ).toBe('quest')
  })

  it('has nothing left to suggest when everything is done', () => {
    expect(deriveCompleteness(FULL).next).toBeNull()
  })

  it('points each action at the tab that can fix it', () => {
    const result = deriveCompleteness({ ...FULL, sectionCount: 0 })
    expect(result.next).toEqual({ id: 'section', label: 'Add a free-form section', tab: 'sections' })
  })

  it('counts whitespace-only text as not done', () => {
    expect(deriveCompleteness({ ...EMPTY, displayName: '  ', bio: '  ' }).percent).toBe(0)
  })
})
