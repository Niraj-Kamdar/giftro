/**
 * The vouch engine: budgets, tallies, clips and previews. Pure functions only.
 *
 * A cycle mints VOTEs from each profile's Aura, lets people spend them on other
 * profiles, and turns the result into bounded Aura movements. The mechanism is
 * docs/aura-design.md; this module is the arithmetic, with no D1 and no React
 * so every edge case below is a unit test rather than a live experiment.
 *
 * The shape of the resolution, from the design doc:
 *
 *   target_delta = clip(cycle_vouch_for - cycle_vouch_against, ceiling, floor)
 *   voter_delta  = clip(Σ(my_vote × result[+1/-1]),             ceiling, floor)
 *
 * Three properties this module is responsible for:
 *
 * - **Everything is bounded.** A coordinated ring can move a target by at most
 *   its ceiling and a voter by at most their floor, no matter how many votes
 *   arrive or how large a weight claims to be.
 * - **Nothing can go negative.** A floor is a bound, and zero is a wall: a
 *   profile's Aura never drops below nothing.
 * - **The arithmetic cannot overflow into nonsense.** Sums saturate at
 *   Number.MAX_SAFE_INTEGER, so a huge ring produces the clip, not Infinity or
 *   NaN.
 *
 * Rejection here is only for votes that could never be legitimate (self,
 * unknown profile, blocked, duplicate, malformed weight). Cast-time guards --
 * minimum Aura, budget, one wallet per voter -- live in the API, because they
 * depend on the moment a vote is cast rather than on the tally.
 */

/* ── Config: every knob in one place ────────────────────────────────────── */

export type VouchConfig = {
  /** Share of current Aura minted as VOTEs each cycle. */
  budgetRate: number
  /** Below this Aura a profile mints no VOTEs at all (the sybil floor). */
  minAuraToVote: number
  /** Points one VOTE is worth before clipping. */
  voteUnit: number
  /**
   * Most weight one voter may put on one target in one cycle. Also the cap the
   * cast endpoint enforces, so a whale spreads out instead of dumping.
   */
  maxWeightPerTarget: number

  /**
   * Upside bound on what votes can do to a target, as a share of its Aura...
   */
  targetCeilingRate: number
  /** ...never less than this, so a zero-Aura newcomer can still move... */
  targetCeilingMin: number
  /** ...and never more than this, so a huge profile cannot be catapulted. */
  targetCeilingAbs: number

  /** Downside bound, same three pieces. Deliberately looser than the ceiling. */
  targetFloorRate: number
  targetFloorMin: number
  targetFloorAbs: number

  /** Bounds on what being right or wrong does to the VOTER's own Aura. */
  voterCeilingRate: number
  voterCeilingMin: number
  voterCeilingAbs: number
  voterFloorRate: number
  voterFloorMin: number
  voterFloorAbs: number

  /** How long a cycle stays open when an admin opens one. */
  cycleDays: number
  /** How long after resolution a profile may contest its movement. */
  contestWindowHours: number
  /** How long a bought Aura stays visibly provisional. */
  vestingDays: number

  /** F-081: what one paid VOTE pack contains, and what it costs. */
  votePackSize: number
  votePackPriceCents: number
  /** F-082: what one vesting Aura pack contains, and what it costs. */
  auraPackSize: number
  auraPackPriceCents: number
  /** Ceiling on packs in one purchase, so a typo cannot become a huge quote. */
  maxPurchasePacks: number
}

/**
 * The defaults.
 *
 * PROVISIONAL, all of them. The design doc says the exact clip percentages and
 * the vesting curve are product tuning to be decided once there is a v1 to
 * tune against, so these are starting numbers chosen to be explainable, not
 * calibrated ones:
 *
 * - A 10% budget means a 1,000-Aura profile gets 100 VOTEs a cycle.
 * - The 100-Aura sybil floor means a fresh profile gets none until it has
 *   earned something real, which is the whole sybil argument.
 * - The target ceiling (20%, max 500) is tighter than the floor (40%, max
 *   1,000): trust is slow to earn and quick to lose, but a pile-on cannot wipe
 *   somebody out in one cycle.
 * - The voter bounds are smaller than the target bounds because a vote is a
 *   smaller act than being voted on.
 *
 * Editing this object edits the engine; a cycle that already opened keeps the
 * copy frozen in `vouch_cycle.config`, so retuning never rewrites history.
 */
export const VOUCH_CONFIG: VouchConfig = {
  budgetRate: 0.1,
  minAuraToVote: 100,
  voteUnit: 1,
  maxWeightPerTarget: 250,

  targetCeilingRate: 0.2,
  targetCeilingMin: 10,
  targetCeilingAbs: 500,
  targetFloorRate: 0.4,
  targetFloorMin: 25,
  targetFloorAbs: 1000,

  voterCeilingRate: 0.15,
  voterCeilingMin: 5,
  voterCeilingAbs: 300,
  voterFloorRate: 0.3,
  voterFloorMin: 10,
  voterFloorAbs: 600,

  cycleDays: 30,
  contestWindowHours: 72,
  vestingDays: 30,

  votePackSize: 100,
  votePackPriceCents: 500,
  auraPackSize: 100,
  auraPackPriceCents: 1000,
  maxPurchasePacks: 100,
}

/* ── Small numeric hygiene ─────────────────────────────────────────────── */

/** Sums saturate here rather than becoming Infinity, so a clip still applies. */
const MAX_SUM = Number.MAX_SAFE_INTEGER

/** A finite integer, or 0. Aura is a count, never a fraction or NaN. */
export function sanitizeAmount(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(MAX_SUM, Math.trunc(value)))
}

/**
 * Addition that cannot leave the safe range.
 *
 * `a + b` on two huge integers is still a Number (up to 1.8e308), but past
 * 2^53 it silently stops being exact and can eventually become Infinity. A
 * tally is a sum of arbitrary input, so it uses this; a clip bound is computed
 * from one sanitized Aura and stays small.
 */
function saturatingAdd(a: number, b: number): number {
  const sum = a + b
  if (Number.isNaN(sum)) return 0
  if (sum > MAX_SUM) return MAX_SUM
  if (sum < -MAX_SUM) return -MAX_SUM
  return sum
}

/* ── Budget issuance (F-080) ───────────────────────────────────────────── */

/**
 * VOTEs a profile's Aura mints for a cycle: roughly 10%, always rounded down.
 *
 * Floors rather than rounds because issuance ADDS to the system: rounding up
 * would mint votes out of nothing, and enough profiles doing that is Aura
 * inflation. Below the sybil floor the answer is zero, which is the design's
 * main defence -- farming Aura first is slower than being a real builder.
 */
export function issuableVotes(aura: number, config: VouchConfig = VOUCH_CONFIG): number {
  const current = sanitizeAmount(aura)
  if (current < sanitizeAmount(config.minAuraToVote)) return 0
  return Math.floor(current * Math.max(0, config.budgetRate))
}

/** Whether a profile at this Aura is allowed to vote at all. */
export function canVote(aura: number, config: VouchConfig = VOUCH_CONFIG): boolean {
  return sanitizeAmount(aura) >= sanitizeAmount(config.minAuraToVote)
}

/**
 * Largest weight a voter may still put on one target.
 *
 * The cast endpoint uses this both to validate a supplied weight and to fill in
 * the default, so the number the client is shown and the number the tally will
 * count come from the same function.
 */
export function maxVoteWeight(
  remainingVotes: number,
  alreadyOnTarget = 0,
  config: VouchConfig = VOUCH_CONFIG,
): number {
  const left = Math.max(0, sanitizeAmount(remainingVotes))
  const cap = Math.max(
    0,
    sanitizeAmount(config.maxWeightPerTarget) - sanitizeAmount(alreadyOnTarget),
  )
  return Math.min(left, cap)
}

/* ── Purchase quotes (F-081, F-082) ───────────────────────────────────── */

export type VouchQuoteKind = 'VOTES' | 'VESTING_AURA'

/**
 * What a purchase would cost and what it would buy.
 *
 * `payment.lamports` is deliberately `null`: the Solana half is the existing
 * quote → sign → verify flow (the user's own wallet signs), and until that is
 * wired the record is honestly PENDING_PAYMENT. A quote in cents is the part
 * this engine can promise; the exchange rate is the part only the mint quote
 * can, at the moment somebody pays.
 */
export type VouchQuote = {
  kind: VouchQuoteKind
  packs: number
  /** Always one of these is non-zero, matching kind. */
  votes: number
  aura: number
  priceCents: number
  currency: 'USD'
  payment: {
    method: 'SOLANA'
    status: 'PENDING_PAYMENT'
    lamports: null
  }
}

/** Returns null for a pack count that is not a whole number in range. */
export function quotePurchase(
  kind: VouchQuoteKind,
  packs: number,
  config: VouchConfig = VOUCH_CONFIG,
): VouchQuote | null {
  if (!Number.isInteger(packs) || packs < 1 || packs > config.maxPurchasePacks) return null

  return {
    kind,
    packs,
    votes: kind === 'VOTES' ? packs * config.votePackSize : 0,
    aura: kind === 'VESTING_AURA' ? packs * config.auraPackSize : 0,
    priceCents: packs * (kind === 'VOTES' ? config.votePackPriceCents : config.auraPackPriceCents),
    currency: 'USD',
    payment: { method: 'SOLANA', status: 'PENDING_PAYMENT', lamports: null },
  }
}

/* ── Clipping ──────────────────────────────────────────────────────────── */

export type ClipBoundConfig = {
  rate: number
  min: number
  abs: number
}

/**
 * One side's magnitude: the share of Aura, kept inside [min, abs].
 *
 * `min` is what lets a zero-Aura profile move at all -- a purely proportional
 * bound would pin every newcomer at zero forever, which would make vouching
 * useless exactly where it is the only signal.
 */
export function clipMagnitude(aura: number, bound: ClipBoundConfig): number {
  const current = sanitizeAmount(aura)
  const share = Math.floor(current * Math.max(0, bound.rate))
  return Math.max(
    0,
    Math.min(sanitizeAmount(bound.abs), Math.max(sanitizeAmount(bound.min), share)),
  )
}

export type ClipResult = { delta: number; clipped: boolean }

/** `raw` bounded to [-floor, +ceiling]. A tie (raw 0) is 0 with no clip. */
export function clipDelta(
  raw: number,
  aura: number,
  config: VouchConfig = VOUCH_CONFIG,
): ClipResult {
  const value = Number.isFinite(raw) ? Math.trunc(raw) : 0
  const ceiling = clipMagnitude(aura, {
    rate: config.targetCeilingRate,
    min: config.targetCeilingMin,
    abs: config.targetCeilingAbs,
  })
  const floor = -clipMagnitude(aura, {
    rate: config.targetFloorRate,
    min: config.targetFloorMin,
    abs: config.targetFloorAbs,
  })
  const delta = Math.max(floor, Math.min(ceiling, value))
  return { delta, clipped: delta !== value }
}

/** The voter half: a different (smaller) pair of bounds on the same shape. */
export function clipVoterDelta(
  raw: number,
  aura: number,
  config: VouchConfig = VOUCH_CONFIG,
): ClipResult {
  const value = Number.isFinite(raw) ? Math.trunc(raw) : 0
  const ceiling = clipMagnitude(aura, {
    rate: config.voterCeilingRate,
    min: config.voterCeilingMin,
    abs: config.voterCeilingAbs,
  })
  const floor = -clipMagnitude(aura, {
    rate: config.voterFloorRate,
    min: config.voterFloorMin,
    abs: config.voterFloorAbs,
  })
  const delta = Math.max(floor, Math.min(ceiling, value))
  return { delta, clipped: delta !== value }
}

/* ── Tally ─────────────────────────────────────────────────────────────── */

export type VouchDirection = 'UP' | 'DOWN'

export type VouchVoteInput = {
  voterId: string
  targetId: string
  direction: VouchDirection
  weight: number
}

/** One direction of the `block` table: owner does not want to see blocked. */
export type VouchBlock = { ownerId: string; blockedId: string }

export type VouchProfileInput = {
  id: string
  handle: string
  aura: number
}

export type VouchRejectReason =
  'SELF' | 'UNKNOWN_PROFILE' | 'BLOCKED' | 'DUPLICATE' | 'INVALID_WEIGHT' | 'INVALID_DIRECTION'

export type VouchRejectedVote = {
  /** Position in the input list, so a caller can point at the offending row. */
  index: number
  vote: VouchVoteInput
  reason: VouchRejectReason
}

export type VouchTallyEntry = {
  targetId: string
  /** Summed weight in each direction, never vote counts. */
  upWeight: number
  downWeight: number
  /** up - down. A tie is exactly 0. */
  netWeight: number
  voters: number
  /** Votes whose weight was cut to the per-target cap. */
  cappedVotes: number
}

export type VouchTally = {
  byTarget: Map<string, VouchTallyEntry>
  /** Votes that counted, in input order, with their effective weight. */
  counted: { index: number; vote: VouchVoteInput; weight: number }[]
  rejected: VouchRejectedVote[]
}

function emptyTally(targetId: string): VouchTallyEntry {
  return { targetId, upWeight: 0, downWeight: 0, netWeight: 0, voters: 0, cappedVotes: 0 }
}

/**
 * Adds up the votes that could ever count.
 *
 * Rejections are final and per-vote:
 *
 * - **SELF** -- voting on yourself is not a strong vote, it is nonsense.
 * - **UNKNOWN_PROFILE** -- either end missing from the snapshot.
 * - **BLOCKED** -- either direction of a block, so a blocked person cannot
 *   press down on the person who blocked them, and vice versa.
 * - **DUPLICATE** -- one voter, one target, one cycle. The first valid vote
 *   wins; the DB has the same UNIQUE, this is the preview agreeing with it.
 * - **INVALID_WEIGHT / INVALID_DIRECTION** -- a stored row that could not have
 *   been written by the API. Counted as rejected rather than thrown, so one
 *   corrupt row cannot stop a cycle from previewing.
 *
 * Weight above `maxWeightPerTarget` is CAPPED, not rejected: the vote is real,
 * and dropping it would silently discard somebody's act because a config
 * changed. The cap is the copy in the frozen cycle config.
 */
export function tallyVotes(
  profiles: readonly VouchProfileInput[],
  votes: readonly VouchVoteInput[],
  blocks: readonly VouchBlock[] = [],
  config: VouchConfig = VOUCH_CONFIG,
): VouchTally {
  const known = new Set(profiles.map((profile) => profile.id))
  const pairs = new Set<string>()
  for (const block of blocks) {
    pairs.add(`${block.ownerId}\u0000${block.blockedId}`)
  }
  const isBlocked = (a: string, b: string): boolean =>
    pairs.has(`${a}\u0000${b}`) || pairs.has(`${b}\u0000${a}`)

  const byTarget = new Map<string, VouchTallyEntry>()
  const candidates: VouchTally['counted'] = []
  const rejected: VouchRejectedVote[] = []
  const cap = Math.max(0, sanitizeAmount(config.maxWeightPerTarget))

  votes.forEach((vote, index) => {
    const reject = (reason: VouchRejectReason) => rejected.push({ index, vote, reason })

    if (vote.direction !== 'UP' && vote.direction !== 'DOWN') return reject('INVALID_DIRECTION')
    if (!Number.isFinite(vote.weight) || !Number.isInteger(vote.weight) || vote.weight <= 0) {
      return reject('INVALID_WEIGHT')
    }
    if (vote.voterId === vote.targetId) return reject('SELF')
    if (!known.has(vote.voterId) || !known.has(vote.targetId)) return reject('UNKNOWN_PROFILE')
    if (isBlocked(vote.voterId, vote.targetId)) return reject('BLOCKED')

    const weight = Math.min(vote.weight, cap)
    if (weight <= 0) return reject('INVALID_WEIGHT')
    candidates.push({ index, vote, weight })
  })

  // The duplicate pass is separate from the loop above so "first valid vote
  // wins" is explicit: a rejected vote never claims the pair.
  const seen = new Set<string>()
  const counted: VouchTally['counted'] = []
  for (const entry of candidates) {
    const pair = `${entry.vote.voterId}\u0000${entry.vote.targetId}`
    if (seen.has(pair)) {
      rejected.push({ index: entry.index, vote: entry.vote, reason: 'DUPLICATE' })
      continue
    }
    seen.add(pair)
    counted.push(entry)

    const tally = byTarget.get(entry.vote.targetId) ?? emptyTally(entry.vote.targetId)
    if (entry.vote.direction === 'UP') {
      tally.upWeight = saturatingAdd(tally.upWeight, entry.weight)
    } else {
      tally.downWeight = saturatingAdd(tally.downWeight, entry.weight)
    }
    tally.netWeight = saturatingAdd(tally.upWeight, -tally.downWeight)
    tally.voters += 1
    if (entry.weight < entry.vote.weight) tally.cappedVotes += 1
    byTarget.set(entry.vote.targetId, tally)
  }

  rejected.sort((a, b) => a.index - b.index)
  return { byTarget, counted, rejected }
}

/* ── Preview (F-079, F-083) ────────────────────────────────────────────── */

export type VouchProfileResult = {
  profileId: string
  handle: string
  auraBefore: number

  /** Weighted tally aimed at this profile. */
  upWeight: number
  downWeight: number
  netWeight: number
  voters: number

  /** What the votes alone would do, before the clip. */
  targetRaw: number
  targetDelta: number
  /** What being right or wrong does to this profile AS A VOTER. */
  voterRaw: number
  voterDelta: number

  /** The two halves together, after the zero wall. */
  delta: number
  auraAfter: number

  clipped: {
    target: boolean
    voter: boolean
    /** The floor would have gone below zero, so it stopped at zero. */
    atZero: boolean
  }
}

export type VouchPreviewTotals = {
  profiles: number
  votes: number
  countedVotes: number
  rejectedVotes: number
  upWeight: number
  downWeight: number
  netWeight: number
  targetDelta: number
  voterDelta: number
  /** Total Aura gained, as a positive number. */
  auraGained: number
  /** Total Aura lost, as a positive number. */
  auraLost: number
  movedUp: number
  movedDown: number
  unchanged: number
  clippedTargets: number
  clippedVoters: number
}

export type VouchPreview = {
  config: VouchConfig
  profiles: VouchProfileResult[]
  rejected: VouchRejectedVote[]
  totals: VouchPreviewTotals
}

export type VouchPreviewInput = {
  profiles: readonly VouchProfileInput[]
  votes: readonly VouchVoteInput[]
  blocks?: readonly VouchBlock[]
  config?: VouchConfig
}

/**
 * Everything a resolution would do, computed and returned without writing.
 *
 * This is the function the admin console renders before COMMIT and the one
 * resolution itself uses -- there is deliberately no second implementation for
 * the write path, so what an admin approves is exactly what lands.
 *
 * A profile with no votes still appears, with a zero delta: "every profile's
 * before/after" is the point, and a missing row would be indistinguishable from
 * a row that did not change.
 */
export function previewVouchCycle(input: VouchPreviewInput): VouchPreview {
  const config = input.config ?? VOUCH_CONFIG

  // First occurrence wins; a duplicate id would otherwise silently overwrite
  // and make the preview's row count disagree with the snapshot's.
  const profiles = new Map<string, VouchProfileInput>()
  for (const profile of input.profiles) {
    if (profiles.has(profile.id)) continue
    profiles.set(profile.id, {
      id: profile.id,
      handle: profile.handle,
      aura: sanitizeAmount(profile.aura),
    })
  }

  const snapshot = [...profiles.values()]
  const { byTarget, counted, rejected } = tallyVotes(snapshot, input.votes, input.blocks, config)

  // Target movement first, because voter accountability resolves against it:
  // "was I right" means "did the target move the way I pointed".
  const targetResult = new Map<string, ClipResult & { raw: number }>()
  for (const profile of snapshot) {
    const tally = byTarget.get(profile.id)
    const raw = tally ? saturatingAdd(tally.netWeight * Math.max(0, config.voteUnit), 0) : 0
    targetResult.set(profile.id, { raw, ...clipDelta(raw, profile.aura, config) })
  }

  // A vote is "right" when the target moved the way it was pointed. A tie
  // moves nobody, so it rewards and punishes nobody.
  const voterScore = new Map<string, number>()
  for (const entry of counted) {
    const outcome = targetResult.get(entry.vote.targetId)?.delta ?? 0
    const sign = outcome > 0 ? 1 : outcome < 0 ? -1 : 0
    const agreement = sign === 0 ? 0 : entry.vote.direction === 'UP' ? sign : -sign
    voterScore.set(
      entry.vote.voterId,
      saturatingAdd(voterScore.get(entry.vote.voterId) ?? 0, agreement * entry.weight),
    )
  }

  const results: VouchProfileResult[] = snapshot.map((profile) => {
    const tally = byTarget.get(profile.id)
    const target = targetResult.get(profile.id) ?? { raw: 0, delta: 0, clipped: false }
    const rawVoter = voterScore.get(profile.id) ?? 0
    const voter = clipVoterDelta(rawVoter, profile.aura, config)

    const combined = saturatingAdd(target.delta, voter.delta)
    // Zero is a wall, not a floor: Aura is a score, and a negative one is not
    // a number anybody can plot or explain.
    const delta = Math.max(-profile.aura, combined)

    return {
      profileId: profile.id,
      handle: profile.handle,
      auraBefore: profile.aura,
      upWeight: tally?.upWeight ?? 0,
      downWeight: tally?.downWeight ?? 0,
      netWeight: tally?.netWeight ?? 0,
      voters: tally?.voters ?? 0,
      targetRaw: target.raw,
      targetDelta: target.delta,
      voterRaw: rawVoter,
      voterDelta: voter.delta,
      delta,
      auraAfter: profile.aura + delta,
      clipped: {
        target: target.clipped,
        voter: voter.clipped,
        atZero: combined < -profile.aura,
      },
    }
  })

  const totals = results.reduce<VouchPreviewTotals>(
    (sum, result) => {
      sum.profiles += 1
      sum.upWeight = saturatingAdd(sum.upWeight, result.upWeight)
      sum.downWeight = saturatingAdd(sum.downWeight, result.downWeight)
      sum.netWeight = saturatingAdd(sum.netWeight, result.netWeight)
      sum.targetDelta = saturatingAdd(sum.targetDelta, result.targetDelta)
      sum.voterDelta = saturatingAdd(sum.voterDelta, result.voterDelta)
      if (result.delta > 0) {
        sum.auraGained = saturatingAdd(sum.auraGained, result.delta)
        sum.movedUp += 1
      } else if (result.delta < 0) {
        sum.auraLost = saturatingAdd(sum.auraLost, -result.delta)
        sum.movedDown += 1
      } else {
        sum.unchanged += 1
      }
      if (result.clipped.target) sum.clippedTargets += 1
      if (result.clipped.voter) sum.clippedVoters += 1
      return sum
    },
    {
      profiles: 0,
      votes: input.votes.length,
      countedVotes: counted.length,
      rejectedVotes: rejected.length,
      upWeight: 0,
      downWeight: 0,
      netWeight: 0,
      targetDelta: 0,
      voterDelta: 0,
      auraGained: 0,
      auraLost: 0,
      movedUp: 0,
      movedDown: 0,
      unchanged: 0,
      clippedTargets: 0,
      clippedVoters: 0,
    },
  )

  return { config, profiles: results, rejected, totals }
}
