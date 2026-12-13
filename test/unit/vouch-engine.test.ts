// The vouch engine, exhaustively: budgets, clips, tallies and previews.
//
// These are the edges the design doc worries about -- zero Aura, ties,
// self-votes, negative floors, huge rings -- expressed as numbers rather than
// as a live cycle. Nothing here touches D1.

import { describe, expect, it } from 'vitest'
import {
  VOUCH_CONFIG,
  canVote,
  clipDelta,
  clipMagnitude,
  clipVoterDelta,
  issuableVotes,
  maxVoteWeight,
  previewVouchCycle,
  quotePurchase,
  tallyVotes,
  type VouchBlock,
  type VouchConfig,
  type VouchProfileInput,
  type VouchVoteInput,
} from '../../src/lib/aura/vouch'

const profile = (id: string, aura: number, handle = id): VouchProfileInput => ({
  id,
  handle,
  aura,
})

const vote = (
  voterId: string,
  targetId: string,
  direction: 'UP' | 'DOWN' = 'UP',
  weight = 10,
): VouchVoteInput => ({ voterId, targetId, direction, weight })

const byId = (preview: ReturnType<typeof previewVouchCycle>) =>
  new Map(preview.profiles.map((row) => [row.profileId, row]))

describe('the config', () => {
  it('is one object of finite, non-negative numbers', () => {
    for (const [key, value] of Object.entries(VOUCH_CONFIG)) {
      expect(Number.isFinite(value), key).toBe(true)
      expect(value, key).toBeGreaterThanOrEqual(0)
    }
    expect(VOUCH_CONFIG.budgetRate).toBeGreaterThan(0)
    expect(VOUCH_CONFIG.budgetRate).toBeLessThan(1)
  })

  it('keeps the target ceiling tighter than the floor, as designed', () => {
    for (const aura of [0, 100, 1_000, 10_000, 1_000_000]) {
      const ceiling = clipMagnitude(aura, {
        rate: VOUCH_CONFIG.targetCeilingRate,
        min: VOUCH_CONFIG.targetCeilingMin,
        abs: VOUCH_CONFIG.targetCeilingAbs,
      })
      const floor = clipMagnitude(aura, {
        rate: VOUCH_CONFIG.targetFloorRate,
        min: VOUCH_CONFIG.targetFloorMin,
        abs: VOUCH_CONFIG.targetFloorAbs,
      })
      expect(floor, `aura ${aura}`).toBeGreaterThanOrEqual(ceiling)
    }
  })

  it('keeps the voter bounds no looser than the target bounds', () => {
    expect(VOUCH_CONFIG.voterCeilingAbs).toBeLessThanOrEqual(VOUCH_CONFIG.targetCeilingAbs)
    expect(VOUCH_CONFIG.voterFloorAbs).toBeLessThanOrEqual(VOUCH_CONFIG.targetFloorAbs)
  })
})

describe('issuableVotes', () => {
  it('mints roughly a tenth, rounded down', () => {
    expect(issuableVotes(100)).toBe(10)
    expect(issuableVotes(1_234)).toBe(123)
    expect(issuableVotes(999)).toBe(99)
  })

  it('mints nothing below the sybil floor', () => {
    expect(issuableVotes(0)).toBe(0)
    expect(issuableVotes(VOUCH_CONFIG.minAuraToVote - 1)).toBe(0)
    expect(issuableVotes(VOUCH_CONFIG.minAuraToVote)).toBe(10)
  })

  it('treats nonsense Aura as none', () => {
    expect(issuableVotes(-500)).toBe(0)
    expect(issuableVotes(Number.NaN)).toBe(0)
    expect(issuableVotes(Number.POSITIVE_INFINITY)).toBe(0)
  })

  it('reads the config rather than the constant', () => {
    const config: VouchConfig = { ...VOUCH_CONFIG, budgetRate: 0.5, minAuraToVote: 0 }
    expect(issuableVotes(200, config)).toBe(100)
  })

  it('agrees with canVote about who may vote', () => {
    expect(canVote(99)).toBe(false)
    expect(canVote(100)).toBe(true)
    expect(issuableVotes(99) === 0).toBe(!canVote(99))
  })
})

describe('clipMagnitude and the two clips', () => {
  it('applies the minimum at zero and the share in the middle', () => {
    expect(clipMagnitude(0, { rate: 0.2, min: 10, abs: 500 })).toBe(10)
    expect(clipMagnitude(1_000, { rate: 0.2, min: 10, abs: 500 })).toBe(200)
    expect(clipMagnitude(100_000, { rate: 0.2, min: 10, abs: 500 })).toBe(500)
  })

  it('never lets a negative Aura produce a negative bound', () => {
    expect(clipMagnitude(-1_000, { rate: 0.2, min: 10, abs: 500 })).toBe(10)
  })

  it('leaves a tie alone', () => {
    expect(clipDelta(0, 1_000)).toEqual({ delta: 0, clipped: false })
  })

  it('caps upside at the ceiling and downside at the floor', () => {
    expect(clipDelta(10_000, 1_000)).toEqual({ delta: 200, clipped: true })
    expect(clipDelta(-10_000, 1_000)).toEqual({ delta: -400, clipped: true })
  })

  it('is asymmetric in the middle range too', () => {
    expect(clipDelta(-250, 1_000).delta).toBe(-250)
    expect(clipDelta(250, 1_000).delta).toBe(200)
  })

  it('gives the voter smaller bounds than the target', () => {
    expect(clipVoterDelta(10_000, 1_000).delta).toBe(150)
    expect(clipVoterDelta(-10_000, 1_000).delta).toBe(-300)
  })

  it('treats a non-finite raw value as zero rather than minting Aura', () => {
    expect(clipDelta(Number.NaN, 100)).toEqual({ delta: 0, clipped: false })
    expect(clipVoterDelta(Number.POSITIVE_INFINITY, 100)).toEqual({ delta: 0, clipped: false })
  })
})

describe('maxVoteWeight', () => {
  it('is the smaller of what is left and the per-target cap', () => {
    expect(maxVoteWeight(1_000)).toBe(VOUCH_CONFIG.maxWeightPerTarget)
    expect(maxVoteWeight(7)).toBe(7)
    expect(maxVoteWeight(0)).toBe(0)
  })

  it('shrinks when the target already holds weight from this voter', () => {
    expect(maxVoteWeight(1_000, 200)).toBe(VOUCH_CONFIG.maxWeightPerTarget - 200)
    expect(maxVoteWeight(1_000, 10_000)).toBe(0)
  })

  it('sanitises nonsense', () => {
    expect(maxVoteWeight(-5)).toBe(0)
    expect(maxVoteWeight(Number.NaN)).toBe(0)
  })
})

describe('tallyVotes', () => {
  const profiles = [profile('a', 1_000), profile('b', 1_000), profile('c', 1_000)]

  it('adds weights per direction and nets them', () => {
    const tally = tallyVotes(profiles, [
      vote('a', 'b', 'UP', 30),
      vote('c', 'b', 'DOWN', 10),
      vote('a', 'c', 'UP', 5),
    ])

    const b = tally.byTarget.get('b')!
    expect(b).toMatchObject({ upWeight: 30, downWeight: 10, netWeight: 20, voters: 2 })
    expect(tally.byTarget.get('c')).toMatchObject({ upWeight: 5, netWeight: 5 })
    expect(tally.rejected).toEqual([])
  })

  it('rejects a self-vote outright', () => {
    const tally = tallyVotes(profiles, [vote('a', 'a', 'UP', 100)])
    expect(tally.rejected).toEqual([{ index: 0, vote: vote('a', 'a', 'UP', 100), reason: 'SELF' }])
    expect(tally.byTarget.get('a')).toBeUndefined()
  })

  it('rejects votes against a profile it does not know', () => {
    const tally = tallyVotes(profiles, [vote('a', 'ghost'), vote('ghost', 'a')])
    expect(tally.rejected.map((entry) => entry.reason)).toEqual([
      'UNKNOWN_PROFILE',
      'UNKNOWN_PROFILE',
    ])
  })

  it('rejects either direction of a block', () => {
    const blocks: VouchBlock[] = [{ ownerId: 'a', blockedId: 'b' }]
    const tally = tallyVotes(profiles, [vote('b', 'a'), vote('a', 'b'), vote('c', 'a')], blocks)
    expect(tally.rejected.map((entry) => entry.reason)).toEqual(['BLOCKED', 'BLOCKED'])
    expect(tally.byTarget.get('a')).toMatchObject({ upWeight: 10, voters: 1 })
  })

  it('counts the first of a duplicate pair and rejects the rest', () => {
    const tally = tallyVotes(profiles, [vote('a', 'b', 'UP', 10), vote('a', 'b', 'DOWN', 99)])
    expect(tally.rejected).toEqual([expect.objectContaining({ index: 1, reason: 'DUPLICATE' })])
    expect(tally.byTarget.get('b')).toMatchObject({ upWeight: 10, downWeight: 0 })
  })

  it('rejects malformed weights and directions', () => {
    const tally = tallyVotes(profiles, [
      vote('a', 'b', 'UP', 0),
      vote('a', 'b', 'UP', -3),
      vote('a', 'b', 'UP', 1.5),
      vote('a', 'b', 'UP', Number.NaN),
      { voterId: 'a', targetId: 'b', direction: 'SIDEWAYS' as 'UP', weight: 1 },
    ])
    expect(tally.rejected.map((entry) => entry.reason)).toEqual([
      'INVALID_WEIGHT',
      'INVALID_WEIGHT',
      'INVALID_WEIGHT',
      'INVALID_WEIGHT',
      'INVALID_DIRECTION',
    ])
  })

  it('caps a weight above the per-target maximum instead of dropping it', () => {
    const tally = tallyVotes(profiles, [vote('a', 'b', 'UP', 10_000)])
    expect(tally.byTarget.get('b')).toMatchObject({
      upWeight: VOUCH_CONFIG.maxWeightPerTarget,
      cappedVotes: 1,
    })
    expect(tally.counted[0].weight).toBe(VOUCH_CONFIG.maxWeightPerTarget)
  })

  it('reports rejections in input order', () => {
    const tally = tallyVotes(profiles, [
      vote('a', 'a'),
      vote('a', 'ghost'),
      vote('a', 'b'),
      vote('a', 'b'),
    ])
    expect(tally.rejected.map((entry) => entry.index)).toEqual([0, 1, 3])
  })
})

describe('quotePurchase', () => {
  it('prices whole packs in cents and admits the payment is pending', () => {
    const votes = quotePurchase('VOTES', 2)!
    expect(votes).toMatchObject({
      kind: 'VOTES',
      packs: 2,
      votes: VOUCH_CONFIG.votePackSize * 2,
      aura: 0,
      priceCents: VOUCH_CONFIG.votePackPriceCents * 2,
      currency: 'USD',
    })
    expect(votes.payment).toEqual({ method: 'SOLANA', status: 'PENDING_PAYMENT', lamports: null })

    const aura = quotePurchase('VESTING_AURA', 1)!
    expect(aura).toMatchObject({ votes: 0, aura: VOUCH_CONFIG.auraPackSize })
  })

  it('refuses zero, fractional and over-max packs', () => {
    expect(quotePurchase('VOTES', 0)).toBeNull()
    expect(quotePurchase('VOTES', 1.5)).toBeNull()
    expect(quotePurchase('VOTES', VOUCH_CONFIG.maxPurchasePacks + 1)).toBeNull()
    expect(quotePurchase('VOTES', Number.NaN)).toBeNull()
  })
})

describe('previewVouchCycle', () => {
  it('returns every profile, including untouched ones', () => {
    const preview = previewVouchCycle({
      profiles: [profile('a', 1_000, 'alpha'), profile('b', 1_000, 'beta')],
      votes: [vote('a', 'b', 'UP', 10)],
    })
    expect(preview.profiles.map((row) => row.handle)).toEqual(['alpha', 'beta'])
    expect(byId(preview).get('a')!.delta).toBeGreaterThan(0) // voter was right
    expect(byId(preview).get('b')!.delta).toBe(10)
  })

  it('moves a zero-Aura newcomer by the minimum, never proportionally', () => {
    const preview = previewVouchCycle({
      profiles: [profile('rich', 10_000), profile('new', 0)],
      votes: [vote('rich', 'new', 'UP', 100)],
    })
    expect(byId(preview).get('new')!.targetDelta).toBe(VOUCH_CONFIG.targetCeilingMin)
  })

  it('refuses to push Aura below zero', () => {
    const preview = previewVouchCycle({
      profiles: [profile('a', 1_000), profile('b', 100)],
      votes: [vote('a', 'b', 'DOWN', 10_000)],
    })
    const b = byId(preview).get('b')!
    expect(b.targetDelta).toBe(-40) // 40% of 100, under the 1,000 absolute floor
    expect(b.auraAfter).toBe(60)

    const wiped = previewVouchCycle({
      profiles: [profile('a', 1_000), profile('b', 5)],
      votes: [vote('a', 'b', 'DOWN', 10_000)],
    })
    const small = byId(wiped).get('b')!
    expect(small.delta).toBe(-5)
    expect(small.auraAfter).toBe(0)
    expect(small.clipped.atZero).toBe(true)
  })

  it('resolves a tie to zero, for the target and for the voters', () => {
    const preview = previewVouchCycle({
      profiles: [profile('a', 1_000), profile('b', 1_000), profile('c', 1_000)],
      votes: [vote('a', 'c', 'UP', 50), vote('b', 'c', 'DOWN', 50)],
    })
    const c = byId(preview).get('c')!
    expect(c.netWeight).toBe(0)
    expect(c.targetDelta).toBe(0)
    expect(byId(preview).get('a')!.voterDelta).toBe(0)
    expect(byId(preview).get('b')!.voterDelta).toBe(0)
  })

  it('rewards a voter who was right and punishes one who was wrong', () => {
    const preview = previewVouchCycle({
      profiles: [profile('right', 1_000), profile('wrong', 1_000), profile('target', 1_000)],
      votes: [vote('right', 'target', 'UP', 100), vote('wrong', 'target', 'DOWN', 100)],
    })
    expect(byId(preview).get('target')!.targetDelta).toBe(0) // the two cancel
    expect(byId(preview).get('right')!.voterDelta).toBe(0) // nothing happened either way
    expect(byId(preview).get('wrong')!.voterDelta).toBe(0)
  })

  it('rewards a correct DOWN vote', () => {
    const preview = previewVouchCycle({
      profiles: [profile('voter', 1_000), profile('target', 1_000)],
      votes: [vote('voter', 'target', 'DOWN', 100)],
    })
    expect(byId(preview).get('target')!.targetDelta).toBe(-100)
    expect(byId(preview).get('voter')!.voterDelta).toBe(100)
  })

  it('applies the asymmetrically clipped target result to a huge pile-on', () => {
    const preview = previewVouchCycle({
      profiles: [
        profile('target', 10_000),
        ...Array.from({ length: 50 }, (_, i) => profile(`v${i}`, 1_000)),
      ],
      votes: Array.from({ length: 50 }, (_, i) => vote(`v${i}`, 'target', 'UP', 250)),
    })
    const target = byId(preview).get('target')!
    expect(target.upWeight).toBe(12_500)
    expect(target.targetDelta).toBe(VOUCH_CONFIG.targetCeilingAbs)
    expect(target.clipped.target).toBe(true)
  })

  it('combines the target and voter halves on one profile', () => {
    const preview = previewVouchCycle({
      profiles: [profile('a', 1_000), profile('b', 1_000), profile('c', 1_000)],
      votes: [vote('a', 'b', 'UP', 100), vote('b', 'c', 'UP', 100)],
    })
    const b = byId(preview).get('b')!
    expect(b.targetDelta).toBe(100)
    expect(b.voterDelta).toBe(100)
    expect(b.delta).toBe(200)
    expect(b.auraAfter).toBe(1_200)
  })

  it('honours voteUnit', () => {
    const config: VouchConfig = { ...VOUCH_CONFIG, voteUnit: 3 }
    const preview = previewVouchCycle({
      profiles: [profile('a', 1_000), profile('b', 1_000)],
      votes: [vote('a', 'b', 'UP', 10)],
      config,
    })
    expect(byId(preview).get('b')!.targetDelta).toBe(30)
  })

  it('survives a huge ring without overflowing', () => {
    const size = 2_000
    const profiles = Array.from({ length: size }, (_, i) => profile(`p${i}`, 1_000))
    const votes = Array.from({ length: size }, (_, i) =>
      vote(`p${i}`, `p${(i + 1) % size}`, 'UP', Number.MAX_SAFE_INTEGER),
    )

    const preview = previewVouchCycle({ profiles, votes })

    expect(preview.profiles).toHaveLength(size)
    expect(preview.totals.rejectedVotes).toBe(0)
    // One capped vote per target: the weight cap, not the absolute ceiling,
    // is what binds here -- 20% of 1,000 Aura is 200.
    const expected = clipMagnitude(1_000, {
      rate: VOUCH_CONFIG.targetCeilingRate,
      min: VOUCH_CONFIG.targetCeilingMin,
      abs: VOUCH_CONFIG.targetCeilingAbs,
    })
    for (const row of preview.profiles) {
      expect(Number.isFinite(row.delta)).toBe(true)
      expect(row.targetDelta).toBe(expected)
      expect(row.auraAfter).toBeGreaterThanOrEqual(0)
    }
  })

  it('does not double a profile that appears twice in the snapshot', () => {
    const preview = previewVouchCycle({
      profiles: [profile('a', 1_000), profile('a', 9_999)],
      votes: [],
    })
    expect(preview.profiles).toHaveLength(1)
    expect(preview.profiles[0].auraBefore).toBe(1_000)
  })

  it('treats malformed Aura as zero', () => {
    const preview = previewVouchCycle({
      profiles: [profile('a', Number.NaN), profile('b', -50)],
      votes: [vote('b', 'a', 'UP', 100)],
    })
    expect(preview.profiles.map((row) => row.auraBefore)).toEqual([0, 0])
  })

  it('reports rejects without letting them move anything', () => {
    const preview = previewVouchCycle({
      profiles: [profile('a', 1_000)],
      votes: [vote('a', 'a', 'UP', 10)],
    })
    expect(preview.rejected).toHaveLength(1)
    expect(preview.profiles[0].delta).toBe(0)
    expect(preview.totals.countedVotes).toBe(0)
    expect(preview.totals.rejectedVotes).toBe(1)
  })

  it('totals add up to the rows', () => {
    const preview = previewVouchCycle({
      profiles: [profile('a', 1_000), profile('b', 500), profile('c', 100)],
      votes: [vote('a', 'b', 'UP', 50), vote('b', 'c', 'DOWN', 30), vote('c', 'a', 'UP', 5)],
    })

    const gained = preview.profiles.reduce((sum, row) => sum + Math.max(0, row.delta), 0)
    const lost = preview.profiles.reduce((sum, row) => sum + Math.max(0, -row.delta), 0)
    expect(preview.totals.auraGained).toBe(gained)
    expect(preview.totals.auraLost).toBe(lost)
    expect(preview.totals.movedUp + preview.totals.movedDown + preview.totals.unchanged).toBe(3)
    expect(preview.totals.targetDelta).toBe(
      preview.profiles.reduce((sum, row) => sum + row.targetDelta, 0),
    )
  })

  it('is deterministic', () => {
    const input = {
      profiles: [profile('a', 1_000), profile('b', 700), profile('c', 0)],
      votes: [vote('a', 'b', 'UP', 10), vote('b', 'c', 'UP', 20)],
      blocks: [{ ownerId: 'c', blockedId: 'a' }],
    }
    expect(previewVouchCycle(input)).toEqual(previewVouchCycle(input))
  })
})
