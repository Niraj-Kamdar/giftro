/**
 * Base Aura: the GitHub signals, the flat rates, the caps, and the breakdown
 * the sheet shows. Every expectation is an exact number on purpose -- this
 * score is public and has to be explainable, so "it moved" is not a test.
 */

import { describe, expect, it } from 'vitest'
import type { GitHubSignals } from '../../src/lib/aura/github'
import {
  GITHUB_SCORE_CAP,
  GITHUB_SIGNAL_WEIGHTS,
  accountAgeYears,
  auraBreakdown,
  baseAuraFromAccounts,
  githubBaseScore,
} from '../../src/lib/aura/score'

const NOW = Date.parse('2026-12-13T00:00:00.000Z')

function signals(overrides: Partial<GitHubSignals> = {}): GitHubSignals {
  return {
    login: 'octocat',
    accountCreatedAt: '2015-12-13T00:00:00.000Z',
    followers: 0,
    following: 0,
    publicRepos: 0,
    stars: 0,
    bio: null,
    ...overrides,
  }
}

const points = (overrides: Partial<GitHubSignals>): number =>
  githubBaseScore(signals(overrides), NOW).total

describe('accountAgeYears', () => {
  it('counts whole years', () => {
    expect(accountAgeYears('2020-12-13T00:00:00.000Z', NOW)).toBe(6)
  })

  it('floors a partial year', () => {
    expect(accountAgeYears('2022-12-20T00:00:00.000Z', NOW)).toBe(3)
  })

  it('treats a missing, malformed or future date as zero', () => {
    expect(accountAgeYears(null, NOW)).toBe(0)
    expect(accountAgeYears('not-a-date', NOW)).toBe(0)
    expect(accountAgeYears('2027-01-01T00:00:00.000Z', NOW)).toBe(0)
  })
})

describe('githubBaseScore', () => {
  it('pays a flat rate per unit', () => {
    expect(points({ accountCreatedAt: '2024-12-13T00:00:00.000Z' })).toBe(200)
    expect(points({ accountCreatedAt: null, followers: 10 })).toBe(50)
    expect(points({ accountCreatedAt: null, publicRepos: 10 })).toBe(100)
    expect(points({ accountCreatedAt: null, stars: 10 })).toBe(20)
  })

  it('caps each signal independently', () => {
    const huge = githubBaseScore(
      signals({ followers: 10_000, publicRepos: 10_000, stars: 10_000 }),
      NOW,
    )
    const byKey = Object.fromEntries(huge.parts.map((part) => [part.key, part.points]))

    expect(byKey.FOLLOWERS).toBe(200)
    expect(byKey.REPOS).toBe(200)
    expect(byKey.STARS).toBe(300)
  })

  it('caps account age at five years of credit', () => {
    const ancient = githubBaseScore(signals({ accountCreatedAt: '1990-01-01T00:00:00.000Z' }), NOW)
    expect(ancient.parts.find((part) => part.key === 'AGE')?.points).toBe(300)
  })

  it('never lets the total exceed the stated cap', () => {
    const everything = githubBaseScore(
      signals({
        accountCreatedAt: '1990-01-01T00:00:00.000Z',
        followers: 10_000,
        publicRepos: 10_000,
        stars: 10_000,
      }),
      NOW,
    )

    expect(everything.total).toBe(GITHUB_SCORE_CAP)
    // The per-signal caps are the whole story: their sum IS the total cap.
    expect(Object.values(GITHUB_SIGNAL_WEIGHTS).reduce((sum, weight) => sum + weight.cap, 0)).toBe(
      GITHUB_SCORE_CAP,
    )
  })

  it('scores an unknown star count as zero, not as a failure', () => {
    const unknown = githubBaseScore(signals({ accountCreatedAt: null, stars: null }), NOW)
    expect(unknown.parts.find((part) => part.key === 'STARS')?.points).toBe(0)
    expect(unknown.total).toBe(0)
  })

  it('clamps negatives rather than subtracting', () => {
    expect(points({ accountCreatedAt: null, followers: -50, publicRepos: -1, stars: -1 })).toBe(0)
  })
})

describe('baseAuraFromAccounts', () => {
  const verified = (overrides: Record<string, unknown> = {}) => ({
    provider: 'GITHUB',
    verified: true,
    signals: {
      login: 'octocat',
      accountCreatedAt: '2015-12-13T00:00:00.000Z',
      followers: 10,
      publicRepos: 5,
      stars: 7,
    },
    ...overrides,
  })

  it('sums verified GitHub accounts', () => {
    // 300 age (capped) + 50 followers + 50 repos + 14 stars.
    expect(baseAuraFromAccounts([verified()], NOW)).toBe(414)
  })

  it('ignores unverified rows: a challenge is not a claim', () => {
    expect(baseAuraFromAccounts([verified({ verified: false })], NOW)).toBe(0)
  })

  it('ignores providers with no live data source', () => {
    expect(baseAuraFromAccounts([verified({ provider: 'X' })], NOW)).toBe(0)
  })

  it('ignores a signals blob that is not the shape it expects', () => {
    expect(baseAuraFromAccounts([verified({ signals: { state: 'PENDING' } })], NOW)).toBe(0)
  })
})

describe('auraBreakdown', () => {
  it('adds the three live sources and lists vouches as not live', () => {
    const breakdown = auraBreakdown({ baseAura: 414, questAura: 800, badgeAura: 250 })

    expect(breakdown.total).toBe(1464)
    expect(breakdown.sources.map((source) => source.key)).toEqual([
      'BASE',
      'QUESTS',
      'BADGES',
      'VOUCHES',
    ])
    expect(breakdown.sources.find((source) => source.key === 'VOUCHES')).toMatchObject({
      live: false,
      value: null,
    })
  })

  it('treats absent and negative inputs as zero', () => {
    expect(auraBreakdown({}).total).toBe(0)
    expect(auraBreakdown({ baseAura: -10, questAura: -1 }).total).toBe(0)
  })
})
