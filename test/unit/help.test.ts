/**
 * F-143: the help corpus is data, so its shape and its search are testable.
 *
 * Content correctness is review, not tests; what is pinned here is what would
 * break the pages silently: duplicate slugs (one page would shadow another),
 * an empty topic, and a search that stops matching what it promises.
 */

import { describe, expect, it } from 'vitest'
import { HELP_TOPICS, helpSearch, helpTopic } from '../../src/lib/help/topics'

describe('help corpus', () => {
  it('has unique slugs and a filled-in topic each', () => {
    const slugs = HELP_TOPICS.map((topic) => topic.slug)
    expect(new Set(slugs).size).toBe(slugs.length)

    for (const topic of HELP_TOPICS) {
      expect(topic.slug).toMatch(/^[a-z0-9-]+$/)
      expect(topic.title.length).toBeGreaterThan(0)
      expect(topic.summary.length).toBeGreaterThan(0)
      expect(topic.sections.length).toBeGreaterThan(0)
      for (const section of topic.sections) {
        expect(section.heading.length).toBeGreaterThan(0)
        const content =
          (section.body?.length ?? 0) + (section.steps?.length ?? 0) + (section.note ? 1 : 0)
        expect(content, `${topic.slug}/${section.heading}`).toBeGreaterThan(0)
      }
    }
  })

  it('covers the six topics the roadmap names', () => {
    expect(HELP_TOPICS.map((topic) => topic.slug)).toEqual(
      expect.arrayContaining([
        'getting-started',
        'claiming-a-handle',
        'org-badges',
        'minting',
        'aura',
        'account-recovery',
      ]),
    )
  })

  it('looks topics up by slug', () => {
    expect(helpTopic('minting')?.title).toBe('Minting')
    expect(helpTopic('nope')).toBeUndefined()
  })
})

describe('helpSearch', () => {
  it('returns the whole index for an empty query', () => {
    expect(helpSearch('')).toHaveLength(HELP_TOPICS.length)
    expect(helpSearch('   ')).toHaveLength(HELP_TOPICS.length)
  })

  it('matches a title, a body word and a step, case-insensitively', () => {
    expect(helpSearch('MINTING').map((topic) => topic.slug)).toContain('minting')
    expect(helpSearch('soulbound').map((topic) => topic.slug)).toContain('minting')
    expect(helpSearch('magic link').map((topic) => topic.slug)).toEqual(
      expect.arrayContaining(['account-recovery']),
    )
  })

  it('narrows when the query has more words', () => {
    const one = helpSearch('wallet')
    const two = helpSearch('wallet recovery')
    expect(two.length).toBeLessThanOrEqual(one.length)
    expect(two.map((topic) => topic.slug)).toContain('account-recovery')
  })

  it('returns nothing for a word nobody wrote', () => {
    expect(helpSearch('zeppelin')).toEqual([])
  })

  it('honours a limit', () => {
    expect(helpSearch('', 2)).toHaveLength(2)
  })
})
