/**
 * Vouch storage: cycles, budgets, votes, contests, purchases, vesting and the
 * Aura ledger.
 *
 * The invariants this module owns beyond the SQL:
 *
 * - **Aura is derived.** `currentAuraByProfile` adds the ledger to the same
 *   base + quest + badge derivations the sheet uses; nothing stores a total.
 * - **Resolution is one batch.** The cycle UPDATE is `WHERE status = 'OPEN'`
 *   and every ledger write in that batch is guarded on the timestamp that
 *   UPDATE wrote, so a second resolution writes nothing. The ledger's unique
 *   index is the belt to that suspenders.
 * - **A vote is a transaction.** The vote INSERT and the budget UPDATE share
 *   one `batch()`; the budget's CHECK constraint turns an overspend into a
 *   rollback of both, so a race cannot spend without voting or vote for free.
 * - **A purchase never applies itself.** Purchases are created PENDING_PAYMENT
 *   and only a verified payment can call `applyPurchase`; vesting Aura is
 *   provisional until `releaseDueVesting` settles it.
 */

import { baseAuraFromAccounts } from './score'
import {
  VOUCH_CONFIG,
  canVote,
  issuableVotes,
  maxVoteWeight,
  previewVouchCycle,
  type VouchBlock,
  type VouchConfig,
  type VouchDirection,
  type VouchPreview,
  type VouchVoteInput,
} from './vouch'
import { QUEST_XP } from '../sheet/view'
import { badgeAura, type BadgeKind } from '../validation/badge'
import { isRecord } from '../validation/field'
import { normalizeHandle } from '../validation/handle'
import { isUniqueViolation, type Profile } from '../db/profile'

/* ── Types ─────────────────────────────────────────────────────────────── */

export type VouchCycleStatus = 'DRAFT' | 'OPEN' | 'RESOLVED' | 'CANCELLED'

export type VouchCycleSummary = {
  profiles: number
  votes: number
  countedVotes: number
  rejectedVotes: number
  upWeight: number
  downWeight: number
  netWeight: number
  targetDelta: number
  voterDelta: number
  auraGained: number
  auraLost: number
  movedUp: number
  movedDown: number
  unchanged: number
  ledgerEntries: number
}

export type VouchCycle = {
  id: string
  status: VouchCycleStatus
  config: VouchConfig
  openedAt: string | null
  openedBy: string | null
  closesAt: string | null
  resolvedAt: string | null
  resolvedBy: string | null
  contestEndsAt: string | null
  summary: VouchCycleSummary | null
  createdAt: string
}

export type VouchBudget = {
  cycleId: string
  profileId: string
  auraAtIssue: number
  votesIssued: number
  votesBought: number
  votesSpent: number
  remaining: number
}

export type VouchVoteRecord = {
  id: string
  cycleId: string
  cycleStatus: VouchCycleStatus
  voterProfileId: string
  voterHandle: string
  voterDisplayName: string
  targetProfileId: string
  targetHandle: string
  targetDisplayName: string
  direction: VouchDirection
  weight: number
  source: 'BUDGET' | 'PURCHASE'
  createdAt: string
}

export type VouchContest = {
  id: string
  cycleId: string
  profileId: string
  handle: string
  delta: number
  reason: string | null
  status: 'OPEN' | 'UPHELD' | 'DISMISSED'
  createdAt: string
  decidedAt: string | null
  decidedBy: string | null
  resolution: string | null
}

export type VouchPurchaseKind = 'VOTES' | 'VESTING_AURA'
export type VouchPurchaseStatus = 'PENDING_PAYMENT' | 'PAID' | 'APPLIED' | 'CANCELLED' | 'EXPIRED'

export type VouchPurchase = {
  id: string
  profileId: string
  kind: VouchPurchaseKind
  votes: number
  aura: number
  priceCents: number
  currency: string
  status: VouchPurchaseStatus
  /** The stored Solana quote JSON, decoded by the API with `parsePaymentQuote`. */
  quote: string | null
  signature: string | null
  asset: string | null
  createdAt: string
  paidAt: string | null
  appliedAt: string | null
}

export type VouchVesting = {
  id: string
  purchaseId: string
  profileId: string
  aura: number
  vested: number
  contested: number
  /** aura - vested - contested: the visibly provisional part. */
  provisional: number
  status: 'VESTING' | 'VESTED' | 'CONTESTED' | 'CANCELLED'
  startsAt: string
  endsAt: string
  createdAt: string
}

export type AuraLedgerEntry = {
  id: number
  profileId: string
  cycleId: string | null
  kind: 'VOUCH_TARGET' | 'VOUCH_VOTER' | 'CONTEST' | 'VESTING'
  delta: number
  auraBefore: number
  auraAfter: number
  detail: string | null
  createdAt: string
}

export type ProfileAura = {
  profileId: string
  handle: string
  aura: number
}

/* ── Defensive decoding ────────────────────────────────────────────────── */

/**
 * A cycle's config crossed a column boundary and may predate the current
 * shape (a key added later, a value corrupted by hand). Every key merges over
 * the current default and is range-checked, the way banner config does it --
 * a malformed row must render a cycle, not throw inside a preview.
 */
export function parseVouchConfig(raw: string | null): VouchConfig {
  const config: VouchConfig = { ...VOUCH_CONFIG }
  if (!raw) return config

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return config
  }
  if (!isRecord(parsed)) return config

  for (const key of Object.keys(VOUCH_CONFIG) as (keyof VouchConfig)[]) {
    const value = parsed[key]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      config[key] = value
    }
  }
  return config
}

function parseSummary(raw: string | null): VouchCycleSummary | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    return isRecord(parsed) ? (parsed as unknown as VouchCycleSummary) : null
  } catch {
    return null
  }
}

/* ── Cycle rows ───────────────────────────────────────────────────────── */

type VouchCycleRow = {
  id: string
  status: VouchCycleStatus
  config: string
  opened_at: string | null
  opened_by: string | null
  closes_at: string | null
  resolved_at: string | null
  resolved_by: string | null
  contest_ends_at: string | null
  summary: string | null
  created_at: string
}

function toCycle(row: VouchCycleRow): VouchCycle {
  return {
    id: row.id,
    status: row.status,
    config: parseVouchConfig(row.config),
    openedAt: row.opened_at,
    openedBy: row.opened_by,
    closesAt: row.closes_at,
    resolvedAt: row.resolved_at,
    resolvedBy: row.resolved_by,
    contestEndsAt: row.contest_ends_at,
    summary: parseSummary(row.summary),
    createdAt: row.created_at,
  }
}

export async function findCycleById(db: D1Database, id: string): Promise<VouchCycle | null> {
  const row = await db
    .prepare('SELECT * FROM vouch_cycle WHERE id = ?')
    .bind(id)
    .first<VouchCycleRow>()
  return row ? toCycle(row) : null
}

export async function findCycleByStatus(
  db: D1Database,
  status: VouchCycleStatus,
): Promise<VouchCycle | null> {
  const row = await db
    .prepare('SELECT * FROM vouch_cycle WHERE status = ? ORDER BY created_at DESC LIMIT 1')
    .bind(status)
    .first<VouchCycleRow>()
  return row ? toCycle(row) : null
}

export const findOpenCycle = (db: D1Database) => findCycleByStatus(db, 'OPEN')

/** History, newest first. The console shows the resolved ones. */
export async function listCycles(db: D1Database, limit = 24): Promise<VouchCycle[]> {
  const bounded = Math.min(100, Math.max(1, Math.trunc(limit) || 24))
  const { results } = await db
    .prepare('SELECT * FROM vouch_cycle ORDER BY created_at DESC LIMIT ?')
    .bind(bounded)
    .all<VouchCycleRow>()
  return results.map(toCycle)
}

/** The most recent resolved cycle whose contest window is still open. */
export async function findContestableCycle(
  db: D1Database,
  now = new Date(),
): Promise<VouchCycle | null> {
  const row = await db
    .prepare(
      `SELECT * FROM vouch_cycle
        WHERE status = 'RESOLVED' AND contest_ends_at IS NOT NULL AND contest_ends_at > ?
        ORDER BY resolved_at DESC LIMIT 1`,
    )
    .bind(now.toISOString())
    .first<VouchCycleRow>()
  return row ? toCycle(row) : null
}

/* ── The Aura a cycle is computed from ─────────────────────────────────── */

/**
 * Every profile's current Aura, derived exactly the way the sheet derives it:
 * base from linked accounts, quest XP, badge Aura, plus whatever vouching has
 * already moved through the ledger.
 *
 * Provisional vesting is deliberately NOT included. It is visible on the vouch
 * page, but a budget minted from Aura that has not locked in would let bought
 * Aura vote before it could be contested -- the opposite of the design.
 *
 * `onlyProfileId` narrows every query to one profile, for the request that
 * needs a single number rather than the whole table.
 */
export async function currentAuraByProfile(
  db: D1Database,
  onlyProfileId?: string,
): Promise<Map<string, ProfileAura>> {
  const filtered = onlyProfileId !== undefined
  const [{ results: profiles }, { results: accounts }, { results: quests }, { results: badges }] =
    await Promise.all([
      db
        .prepare(
          `SELECT p.id, p.handle,
                  COALESCE((SELECT SUM(l.delta) FROM aura_ledger l WHERE l.profile_id = p.id), 0) AS ledger
             FROM profile p
            ${filtered ? 'WHERE p.id = ?' : ''}
            ORDER BY p.handle`,
        )
        .bind(...(filtered ? [onlyProfileId] : []))
        .all<{ id: string; handle: string; ledger: number }>(),
      db
        .prepare(
          `SELECT profile_id, provider, verified, signals FROM linked_account
            ${filtered ? 'WHERE profile_id = ?' : ''}`,
        )
        .bind(...(filtered ? [onlyProfileId] : []))
        .all<{ profile_id: string; provider: string; verified: number; signals: string | null }>(),
      db
        .prepare(
          `SELECT profile_id, type, COUNT(*) AS n FROM quest
            ${filtered ? 'WHERE profile_id = ?' : ''}
            GROUP BY profile_id, type`,
        )
        .bind(...(filtered ? [onlyProfileId] : []))
        .all<{ profile_id: string; type: keyof typeof QUEST_XP; n: number }>(),
      db
        .prepare(
          `SELECT b.recipient_profile_id AS profile_id, t.kind
             FROM badge b JOIN badge_template t ON t.id = b.template_id
            WHERE b.recipient_profile_id IS NOT NULL AND b.status = 'CLAIMED'
              ${filtered ? 'AND b.recipient_profile_id = ?' : ''}`,
        )
        .bind(...(filtered ? [onlyProfileId] : []))
        .all<{ profile_id: string; kind: BadgeKind }>(),
    ])

  const byId = new Map<string, ProfileAura>()
  for (const row of profiles) {
    // The ledger component may be negative (downvotes can outweigh earlier
    // vouches while base Aura covers the difference), so it is summed as-is.
    // Only the final total is clamped at zero.
    byId.set(row.id, { profileId: row.id, handle: row.handle, aura: row.ledger })
  }

  const accountsByProfile = new Map<
    string,
    { provider: string; verified: boolean; signals: unknown }[]
  >()
  for (const account of accounts) {
    const list = accountsByProfile.get(account.profile_id) ?? []
    let signals: unknown = null
    try {
      signals = account.signals === null ? null : JSON.parse(account.signals)
    } catch {
      signals = null
    }
    list.push({ provider: account.provider, verified: account.verified === 1, signals })
    accountsByProfile.set(account.profile_id, list)
  }
  for (const [profileId, list] of accountsByProfile) {
    const entry = byId.get(profileId)
    if (entry) entry.aura += baseAuraFromAccounts(list)
  }

  for (const quest of quests) {
    const entry = byId.get(quest.profile_id)
    if (entry) entry.aura += (QUEST_XP[quest.type] ?? 0) * quest.n
  }

  for (const badge of badges) {
    const entry = byId.get(badge.profile_id)
    if (entry) entry.aura += badgeAura(badge.kind)
  }

  // Aura is a score, never negative: a ledger deficit deeper than the derived
  // base stops at zero, exactly as the engine's floor does.
  for (const entry of byId.values()) entry.aura = Math.max(0, entry.aura)

  return byId
}

/** One profile's settled Aura, and the provisional vesting on top of it. */
export async function auraForProfile(
  db: D1Database,
  profileId: string,
): Promise<{ settled: number; provisional: number }> {
  const one = await currentAuraByProfile(db, profileId)
  return {
    settled: one.get(profileId)?.aura ?? 0,
    provisional: await provisionalAura(db, profileId),
  }
}

/* ── Budgets ──────────────────────────────────────────────────────────── */

type VouchBudgetRow = {
  cycle_id: string
  profile_id: string
  aura_at_issue: number
  votes_issued: number
  votes_bought: number
  votes_spent: number
}

function toBudget(row: VouchBudgetRow): VouchBudget {
  return {
    cycleId: row.cycle_id,
    profileId: row.profile_id,
    auraAtIssue: row.aura_at_issue,
    votesIssued: row.votes_issued,
    votesBought: row.votes_bought,
    votesSpent: row.votes_spent,
    remaining: row.votes_issued + row.votes_bought - row.votes_spent,
  }
}

export async function findBudget(
  db: D1Database,
  cycleId: string,
  profileId: string,
): Promise<VouchBudget | null> {
  const row = await db
    .prepare('SELECT * FROM vouch_budget WHERE cycle_id = ? AND profile_id = ?')
    .bind(cycleId, profileId)
    .first<VouchBudgetRow>()
  return row ? toBudget(row) : null
}

/* ── Opening a cycle ──────────────────────────────────────────────────── */

export type OpenCycleResult =
  { ok: true; cycle: VouchCycle } | { ok: false; reason: 'ALREADY_OPEN'; cycle: VouchCycle }

/** One budget row per statement; a batch is one transaction, so chunks bound it. */
const BUDGET_CHUNK = 40

/**
 * Opens a cycle: snapshot every profile's Aura, mint each budget, then flip
 * the row OPEN.
 *
 * The cycle exists as DRAFT while budgets are written and only becomes OPEN
 * afterwards, so a crash halfway leaves a resumable draft rather than an open
 * cycle with half its voters. Re-running reuses that draft and rewrites its
 * budgets from a fresh snapshot -- opening twice is the same as opening once.
 */
export async function openCycle(
  db: D1Database,
  actor: string | null,
  now = new Date(),
): Promise<OpenCycleResult> {
  const open = await findOpenCycle(db)
  if (open) return { ok: false, reason: 'ALREADY_OPEN', cycle: open }

  const at = now.toISOString()
  const config = VOUCH_CONFIG

  let draft = await findCycleByStatus(db, 'DRAFT')
  if (!draft) {
    const id = crypto.randomUUID()
    try {
      await db
        .prepare(
          `INSERT INTO vouch_cycle (id, status, config, created_at) VALUES (?, 'DRAFT', ?, ?)`,
        )
        .bind(id, JSON.stringify(config), at)
        .run()
    } catch (error) {
      // Another admin's OPEN created the draft between our read and this
      // insert. Theirs is the live one; this request has nothing to do.
      if (!isUniqueViolation(error)) throw error
      const open = await findOpenCycle(db)
      if (open) return { ok: false, reason: 'ALREADY_OPEN', cycle: open }
      // Otherwise a draft exists after all: fall through and reuse it.
    }
    draft = await findCycleByStatus(db, 'DRAFT')
    if (!draft) {
      const open = await findOpenCycle(db)
      if (open) return { ok: false, reason: 'ALREADY_OPEN', cycle: open }
      throw new Error('Could not create a vouch cycle draft.')
    }
  } else {
    await db
      .prepare('UPDATE vouch_cycle SET config = ? WHERE id = ? AND status = ?')
      .bind(JSON.stringify(config), draft.id, 'DRAFT')
      .run()
  }

  // The snapshot is taken once, here, and frozen into vouch_budget.
  const snapshot = await currentAuraByProfile(db)
  const rows = [...snapshot.values()].sort((a, b) => a.handle.localeCompare(b.handle))

  await db.prepare('DELETE FROM vouch_budget WHERE cycle_id = ?').bind(draft.id).run()

  for (let start = 0; start < rows.length; start += BUDGET_CHUNK) {
    const chunk = rows.slice(start, start + BUDGET_CHUNK)
    await db.batch(
      chunk.map((row) =>
        db
          .prepare(
            `INSERT INTO vouch_budget
               (cycle_id, profile_id, aura_at_issue, votes_issued, created_at)
             VALUES (?, ?, ?, ?, ?)`,
          )
          .bind(draft!.id, row.profileId, row.aura, issuableVotes(row.aura, config), at),
      ),
    )
  }

  const closesAt = new Date(now.getTime() + config.cycleDays * 86_400_000).toISOString()
  await db
    .prepare(
      `UPDATE vouch_cycle
          SET status = 'OPEN', opened_at = ?, opened_by = ?, closes_at = ?
        WHERE id = ? AND status = 'DRAFT'`,
    )
    .bind(at, actor, closesAt, draft.id)
    .run()

  return { ok: true, cycle: (await findCycleById(db, draft.id))! }
}

/* ── Casting a vote ──────────────────────────────────────────────────── */

export type CastVoteInput = {
  voter: Pick<Profile, 'id' | 'handle'>
  targetHandle: string
  direction: VouchDirection
  /** Omitted means "as much as this voter may still put here". */
  weight?: number
}

export type CastVoteFailure =
  | 'NO_OPEN_CYCLE'
  | 'CYCLE_CLOSED'
  | 'TARGET_NOT_FOUND'
  | 'SELF'
  | 'BLOCKED'
  | 'NO_BUDGET'
  | 'MIN_AURA'
  | 'ALREADY_VOTED'
  | 'INSUFFICIENT_BUDGET'
  | 'INVALID_WEIGHT'

export type CastVoteResult =
  { ok: true; vote: VouchVoteRecord; budget: VouchBudget } | { ok: false; reason: CastVoteFailure }

export async function castVote(
  db: D1Database,
  input: CastVoteInput,
  now = new Date(),
): Promise<CastVoteResult> {
  const at = now.toISOString()
  const cycle = await findOpenCycle(db)
  if (!cycle) return { ok: false, reason: 'NO_OPEN_CYCLE' }
  if (cycle.closesAt && cycle.closesAt <= at) return { ok: false, reason: 'CYCLE_CLOSED' }

  const target = await db
    .prepare('SELECT id, handle FROM profile WHERE handle = ?')
    .bind(normalizeHandle(input.targetHandle))
    .first<{ id: string; handle: string }>()
  if (!target) return { ok: false, reason: 'TARGET_NOT_FOUND' }
  if (target.id === input.voter.id) return { ok: false, reason: 'SELF' }

  // Either direction of a block stops a vote. The block table is one-way, but a
  // vote is an interaction, so both ends get the same answer.
  const blocked = await db
    .prepare(
      `SELECT 1 FROM block
        WHERE (owner_profile_id = ? AND blocked_profile_id = ?)
           OR (owner_profile_id = ? AND blocked_profile_id = ?)`,
    )
    .bind(input.voter.id, target.id, target.id, input.voter.id)
    .first()
  if (blocked) return { ok: false, reason: 'BLOCKED' }

  const budget = await findBudget(db, cycle.id, input.voter.id)
  // No row means the profile did not exist when the cycle opened. It gets a
  // budget next cycle; joining one mid-flight would be a different snapshot.
  if (!budget) return { ok: false, reason: 'NO_BUDGET' }
  if (!canVote(budget.auraAtIssue, cycle.config)) return { ok: false, reason: 'MIN_AURA' }

  const existing = await db
    .prepare(
      'SELECT 1 FROM vouch_vote WHERE cycle_id = ? AND voter_profile_id = ? AND target_profile_id = ?',
    )
    .bind(cycle.id, input.voter.id, target.id)
    .first()
  if (existing) return { ok: false, reason: 'ALREADY_VOTED' }

  if (budget.remaining <= 0) return { ok: false, reason: 'INSUFFICIENT_BUDGET' }

  const allowed = maxVoteWeight(budget.remaining, 0, cycle.config)
  const weight = input.weight ?? allowed
  if (!Number.isInteger(weight) || weight <= 0 || weight > allowed) {
    return { ok: false, reason: 'INVALID_WEIGHT' }
  }

  const voteId = crypto.randomUUID()
  try {
    // One batch, one transaction: the INSERT and the spend land together or
    // not at all. The budget's CHECK is what turns an overspend into a
    // rollback -- there is no "the UPDATE matched nothing" hole, because the
    // composite FK guarantees the row exists and the UPDATE is unconditional.
    await db.batch([
      db
        .prepare(
          `INSERT INTO vouch_vote
             (id, cycle_id, voter_profile_id, target_profile_id, direction, weight, source, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'BUDGET', ?)`,
        )
        .bind(voteId, cycle.id, input.voter.id, target.id, input.direction, weight, at),
      db
        .prepare(
          `UPDATE vouch_budget SET votes_spent = votes_spent + ?
            WHERE cycle_id = ? AND profile_id = ?`,
        )
        .bind(weight, cycle.id, input.voter.id),
    ])

    return {
      ok: true,
      vote: (await findVoteById(db, voteId))!,
      budget: {
        ...budget,
        votesSpent: budget.votesSpent + weight,
        remaining: budget.remaining - weight,
      },
    }
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: 'ALREADY_VOTED' }
    // The CHECK on vouch_budget fired: the vote was over the remaining budget.
    if (/CHECK constraint failed/i.test(String((error as Error)?.message ?? ''))) {
      return { ok: false, reason: 'INSUFFICIENT_BUDGET' }
    }
    throw error
  }
}

/* ── Reading votes ───────────────────────────────────────────────────── */

const SELECT_VOTE = `
  SELECT v.id, v.cycle_id, c.status AS cycle_status,
         v.voter_profile_id, vp.handle AS voter_handle, vp.display_name AS voter_display_name,
         v.target_profile_id, tp.handle AS target_handle, tp.display_name AS target_display_name,
         v.direction, v.weight, v.source, v.created_at
    FROM vouch_vote v
    JOIN vouch_cycle c ON c.id = v.cycle_id
    JOIN profile vp ON vp.id = v.voter_profile_id
    JOIN profile tp ON tp.id = v.target_profile_id`

export async function findVoteById(db: D1Database, id: string): Promise<VouchVoteRecord | null> {
  const row = await db.prepare(`${SELECT_VOTE} WHERE v.id = ?`).bind(id).first<VoteJoinRow>()
  return row ? toVote(row) : null
}

type VoteJoinRow = {
  id: string
  cycle_id: string
  cycle_status: VouchCycleStatus
  voter_profile_id: string
  voter_handle: string
  voter_display_name: string
  target_profile_id: string
  target_handle: string
  target_display_name: string
  direction: VouchDirection
  weight: number
  source: 'BUDGET' | 'PURCHASE'
  created_at: string
}

function toVote(row: VoteJoinRow): VouchVoteRecord {
  return {
    id: row.id,
    cycleId: row.cycle_id,
    cycleStatus: row.cycle_status,
    voterProfileId: row.voter_profile_id,
    voterHandle: row.voter_handle,
    voterDisplayName: row.voter_display_name,
    targetProfileId: row.target_profile_id,
    targetHandle: row.target_handle,
    targetDisplayName: row.target_display_name,
    direction: row.direction,
    weight: row.weight,
    source: row.source,
    createdAt: row.created_at,
  }
}

/** The votes a profile received -- the panel that makes downvotes visible. */
export async function listVotesReceived(
  db: D1Database,
  profileId: string,
  limit = 50,
): Promise<VouchVoteRecord[]> {
  const bounded = Math.min(200, Math.max(1, Math.trunc(limit) || 50))
  const { results } = await db
    .prepare(`${SELECT_VOTE} WHERE v.target_profile_id = ? ORDER BY v.created_at DESC LIMIT ?`)
    .bind(profileId, bounded)
    .all<VoteJoinRow>()
  return results.map(toVote)
}

/** The votes a profile cast, newest first. */
export async function listVotesByVoter(
  db: D1Database,
  profileId: string,
  limit = 50,
): Promise<VouchVoteRecord[]> {
  const bounded = Math.min(200, Math.max(1, Math.trunc(limit) || 50))
  const { results } = await db
    .prepare(`${SELECT_VOTE} WHERE v.voter_profile_id = ? ORDER BY v.created_at DESC LIMIT ?`)
    .bind(profileId, bounded)
    .all<VoteJoinRow>()
  return results.map(toVote)
}

/* ── Preview and resolution ─────────────────────────────────────────── */

export type CycleInput = {
  cycle: VouchCycle
  profiles: ProfileAura[]
  votes: VouchVoteInput[]
  blocks: VouchBlock[]
}

/** Everything a preview or a resolution reads, in one place. */
export async function loadCycleInput(db: D1Database, cycle: VouchCycle): Promise<CycleInput> {
  const [aura, { results: votes }, { results: blocks }] = await Promise.all([
    currentAuraByProfile(db),
    db
      .prepare(
        `SELECT voter_profile_id, target_profile_id, direction, weight
           FROM vouch_vote WHERE cycle_id = ? ORDER BY created_at, id`,
      )
      .bind(cycle.id)
      .all<{
        voter_profile_id: string
        target_profile_id: string
        direction: VouchDirection
        weight: number
      }>(),
    db
      .prepare('SELECT owner_profile_id, blocked_profile_id FROM block')
      .all<{ owner_profile_id: string; blocked_profile_id: string }>(),
  ])

  return {
    cycle,
    profiles: [...aura.values()],
    votes: votes.map((row) => ({
      voterId: row.voter_profile_id,
      targetId: row.target_profile_id,
      direction: row.direction,
      weight: row.weight,
    })),
    blocks: blocks.map((row) => ({
      ownerId: row.owner_profile_id,
      blockedId: row.blocked_profile_id,
    })),
  }
}

export function previewFromInput(input: CycleInput): VouchPreview {
  return previewVouchCycle({
    profiles: input.profiles.map((row) => ({
      id: row.profileId,
      handle: row.handle,
      aura: row.aura,
    })),
    votes: input.votes,
    blocks: input.blocks,
    config: input.cycle.config,
  })
}

export async function previewCycle(db: D1Database, cycleId: string): Promise<VouchPreview | null> {
  const cycle = await findCycleById(db, cycleId)
  if (!cycle) return null
  return previewFromInput(await loadCycleInput(db, cycle))
}

export function summarizePreview(preview: VouchPreview, ledgerEntries: number): VouchCycleSummary {
  return {
    profiles: preview.totals.profiles,
    votes: preview.totals.votes,
    countedVotes: preview.totals.countedVotes,
    rejectedVotes: preview.totals.rejectedVotes,
    upWeight: preview.totals.upWeight,
    downWeight: preview.totals.downWeight,
    netWeight: preview.totals.netWeight,
    targetDelta: preview.totals.targetDelta,
    voterDelta: preview.totals.voterDelta,
    auraGained: preview.totals.auraGained,
    auraLost: preview.totals.auraLost,
    movedUp: preview.totals.movedUp,
    movedDown: preview.totals.movedDown,
    unchanged: preview.totals.unchanged,
    ledgerEntries,
  }
}

/**
 * The ledger statement for one movement.
 *
 * Deliberately a SELECT: the running balance is computed by SQLite from the
 * rows already in the ledger, so the second movement for the same profile in
 * this batch chains off the first, and a concurrent writer cannot have moved
 * the balance between our read and our write. The WHERE clause is the
 * idempotency guard -- it only writes if THIS resolution is the one that made
 * the cycle RESOLVED (same timestamp), so a replayed resolution inserts
 * nothing.
 */
function ledgerStatement(
  db: D1Database,
  input: {
    profileId: string
    cycleId: string
    kind: 'VOUCH_TARGET' | 'VOUCH_VOTER'
    delta: number
    detail: string
    resolvedAt: string
    now: string
  },
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO aura_ledger
         (profile_id, cycle_id, kind, delta, aura_before, aura_after, detail, created_at)
       SELECT ?, ?, ?, ?,
              COALESCE((SELECT SUM(delta) FROM aura_ledger WHERE profile_id = ?), 0),
              COALESCE((SELECT SUM(delta) FROM aura_ledger WHERE profile_id = ?), 0) + ?,
              ?, ?
        WHERE EXISTS (
          SELECT 1 FROM vouch_cycle WHERE id = ? AND status = 'RESOLVED' AND resolved_at = ?
        )`,
    )
    .bind(
      input.profileId,
      input.cycleId,
      input.kind,
      input.delta,
      input.profileId,
      input.profileId,
      input.delta,
      input.detail,
      input.now,
      input.cycleId,
      input.resolvedAt,
    )
}

export type ResolveCycleResult =
  | { ok: true; cycle: VouchCycle; preview: VouchPreview }
  | { ok: false; reason: 'NOT_FOUND' }
  | { ok: false; reason: 'NOT_OPEN' | 'ALREADY_RESOLVED'; cycle: VouchCycle }

/**
 * Resolves one cycle: preview, then commit every movement in one batch.
 *
 * The batch's first statement is the only one that can transition the cycle;
 * the rest are guarded on the timestamp it writes. A second caller therefore
 * writes no ledger rows, and the unique index on the ledger would refuse them
 * anyway. The loser is told the cycle was already resolved, which is true.
 */
export async function resolveCycle(
  db: D1Database,
  cycleId: string,
  actor: string | null,
  now = new Date(),
): Promise<ResolveCycleResult> {
  const cycle = await findCycleById(db, cycleId)
  if (!cycle) return { ok: false, reason: 'NOT_FOUND' }
  if (cycle.status !== 'OPEN') {
    return {
      ok: false,
      reason: cycle.status === 'RESOLVED' ? 'ALREADY_RESOLVED' : 'NOT_OPEN',
      cycle,
    }
  }

  const preview = previewFromInput(await loadCycleInput(db, cycle))
  const at = now.toISOString()
  const contestEndsAt = new Date(
    now.getTime() + cycle.config.contestWindowHours * 3_600_000,
  ).toISOString()

  // The movements are decided before the statements are built, so the summary
  // can be written by the same UPDATE that resolves the cycle -- one write,
  // no "resolved but the summary is a lie for a moment".
  const movements: {
    profileId: string
    kind: 'VOUCH_TARGET' | 'VOUCH_VOTER'
    delta: number
    detail: string
  }[] = []
  for (const row of preview.profiles) {
    // Target first, voter second: the running balance chains in this order.
    if (row.targetDelta !== 0) {
      movements.push({
        profileId: row.profileId,
        kind: 'VOUCH_TARGET',
        delta: row.targetDelta,
        detail: JSON.stringify({ handle: row.handle, netWeight: row.netWeight }),
      })
    }
    if (row.voterDelta !== 0) {
      movements.push({
        profileId: row.profileId,
        kind: 'VOUCH_VOTER',
        delta: row.voterDelta,
        detail: JSON.stringify({ handle: row.handle, raw: row.voterRaw }),
      })
    }
  }

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE vouch_cycle
            SET status = 'RESOLVED', resolved_at = ?, resolved_by = ?,
                contest_ends_at = ?, summary = ?
          WHERE id = ? AND status = 'OPEN'`,
      )
      .bind(
        at,
        actor,
        contestEndsAt,
        JSON.stringify(summarizePreview(preview, movements.length)),
        cycleId,
      ),
  ]

  for (const movement of movements) {
    statements.push(
      ledgerStatement(db, {
        ...movement,
        cycleId,
        resolvedAt: at,
        now: at,
      }),
    )
  }

  try {
    const [transition] = await db.batch(statements)
    if ((transition.meta.changes ?? 0) === 0) {
      const latest = (await findCycleById(db, cycleId))!
      return { ok: false, reason: 'ALREADY_RESOLVED', cycle: latest }
    }
  } catch (error) {
    // A concurrent resolution won between the read and the batch: the ledger's
    // unique index refused ours. Report that, not a 500.
    if (isUniqueViolation(error)) {
      const latest = (await findCycleById(db, cycleId))!
      return { ok: false, reason: 'ALREADY_RESOLVED', cycle: latest }
    }
    throw error
  }

  return { ok: true, cycle: (await findCycleById(db, cycleId))!, preview }
}

/* ── Contests ───────────────────────────────────────────────────────── */

type ContestRow = {
  id: string
  cycle_id: string
  profile_id: string
  handle: string
  delta: number
  reason: string | null
  status: 'OPEN' | 'UPHELD' | 'DISMISSED'
  created_at: string
  decided_at: string | null
  decided_by: string | null
  resolution: string | null
}

function toContest(row: ContestRow): VouchContest {
  return {
    id: row.id,
    cycleId: row.cycle_id,
    profileId: row.profile_id,
    handle: row.handle,
    delta: row.delta,
    reason: row.reason,
    status: row.status,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
    decidedBy: row.decided_by,
    resolution: row.resolution,
  }
}

const SELECT_CONTEST = `
  SELECT c.*, p.handle
    FROM vouch_contest c JOIN profile p ON p.id = c.profile_id`

export async function listContests(db: D1Database, cycleId?: string): Promise<VouchContest[]> {
  const query = cycleId
    ? db.prepare(`${SELECT_CONTEST} WHERE c.cycle_id = ? ORDER BY c.created_at DESC`).bind(cycleId)
    : db.prepare(`${SELECT_CONTEST} ORDER BY c.created_at DESC LIMIT 200`)
  const { results } = await query.all<ContestRow>()
  return results.map(toContest)
}

export async function listContestsForProfile(
  db: D1Database,
  profileId: string,
): Promise<VouchContest[]> {
  const { results } = await db
    .prepare(`${SELECT_CONTEST} WHERE c.profile_id = ? ORDER BY c.created_at DESC LIMIT 20`)
    .bind(profileId)
    .all<ContestRow>()
  return results.map(toContest)
}

/** A resolved movement still inside its contest window, for the owner's panel. */
export type ContestableMovement = {
  cycleId: string
  resolvedAt: string
  contestEndsAt: string
  delta: number
  contestStatus: 'OPEN' | 'UPHELD' | 'DISMISSED' | null
}

/**
 * What this profile could still contest: one row per resolved cycle whose
 * window is open and whose movement was not zero. `contestStatus` is null when
 * nothing has been filed yet.
 */
export async function listContestableMovements(
  db: D1Database,
  profileId: string,
  now = new Date(),
): Promise<ContestableMovement[]> {
  const { results } = await db
    .prepare(
      `SELECT c.id AS cycle_id, c.resolved_at, c.contest_ends_at,
              COALESCE(SUM(l.delta), 0) AS delta,
              (SELECT vc.status FROM vouch_contest vc
                WHERE vc.cycle_id = c.id AND vc.profile_id = ?) AS contest_status
         FROM vouch_cycle c
         LEFT JOIN aura_ledger l
           ON l.cycle_id = c.id AND l.profile_id = ?
          AND l.kind IN ('VOUCH_TARGET', 'VOUCH_VOTER')
        WHERE c.status = 'RESOLVED' AND c.resolved_at IS NOT NULL
          AND c.contest_ends_at IS NOT NULL AND c.contest_ends_at > ?
        GROUP BY c.id
       HAVING delta != 0
        ORDER BY c.resolved_at DESC`,
    )
    .bind(profileId, profileId, now.toISOString())
    .all<{
      cycle_id: string
      resolved_at: string
      contest_ends_at: string
      delta: number
      contest_status: ContestableMovement['contestStatus']
    }>()

  return results.map((row) => ({
    cycleId: row.cycle_id,
    resolvedAt: row.resolved_at,
    contestEndsAt: row.contest_ends_at,
    delta: row.delta,
    contestStatus: row.contest_status,
  }))
}

export type ContestFailure =
  'NO_CYCLE' | 'WINDOW_CLOSED' | 'NOTHING_TO_CONTEST' | 'ALREADY_CONTESTED'

export type ContestResult =
  { ok: true; contest: VouchContest } | { ok: false; reason: ContestFailure }

/**
 * Files a contest against the movement a resolved cycle applied to one
 * profile. The delta is read back from the ledger, never supplied: a contest
 * is about what actually happened.
 */
export async function insertContest(
  db: D1Database,
  input: { profileId: string; cycleId?: string; reason?: string | null },
  now = new Date(),
): Promise<ContestResult> {
  const cycle = input.cycleId
    ? await findCycleById(db, input.cycleId)
    : await findContestableCycle(db, now)

  if (!cycle || cycle.status !== 'RESOLVED') return { ok: false, reason: 'NO_CYCLE' }
  if (!cycle.contestEndsAt || cycle.contestEndsAt <= now.toISOString()) {
    return { ok: false, reason: 'WINDOW_CLOSED' }
  }

  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(delta), 0) AS delta FROM aura_ledger
        WHERE cycle_id = ? AND profile_id = ? AND kind IN ('VOUCH_TARGET', 'VOUCH_VOTER')`,
    )
    .bind(cycle.id, input.profileId)
    .first<{ delta: number }>()
  const delta = row?.delta ?? 0
  if (delta === 0) return { ok: false, reason: 'NOTHING_TO_CONTEST' }

  const id = crypto.randomUUID()
  try {
    await db
      .prepare(
        `INSERT INTO vouch_contest (id, cycle_id, profile_id, delta, reason, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'OPEN', ?)`,
      )
      .bind(id, cycle.id, input.profileId, delta, input.reason ?? null, now.toISOString())
      .run()
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: 'ALREADY_CONTESTED' }
    throw error
  }

  const contest = (await listContests(db, cycle.id)).find((entry) => entry.id === id)
  return { ok: true, contest: contest! }
}

export type DecideContestResult =
  | { ok: true; contest: VouchContest; reversed: boolean }
  | { ok: false; reason: 'NOT_FOUND' | 'ALREADY_DECIDED' }

/**
 * Upholds or dismisses one contest. Upholding reverses the movement in the
 * ledger, in the same batch as the decision and guarded by it, so a decision
 * and its reversal cannot disagree.
 */
export async function decideContest(
  db: D1Database,
  contestId: string,
  decision: 'UPHELD' | 'DISMISSED',
  actor: string | null,
  resolution: string | null,
  now = new Date(),
): Promise<DecideContestResult> {
  const existing = await db
    .prepare(`${SELECT_CONTEST} WHERE c.id = ?`)
    .bind(contestId)
    .first<ContestRow>()
  if (!existing) return { ok: false, reason: 'NOT_FOUND' }
  if (existing.status !== 'OPEN') return { ok: false, reason: 'ALREADY_DECIDED' }

  const at = now.toISOString()
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE vouch_contest
            SET status = ?, decided_at = ?, decided_by = ?, resolution = ?
          WHERE id = ? AND status = 'OPEN'`,
      )
      .bind(decision, at, actor, resolution, contestId),
  ]

  if (decision === 'UPHELD') {
    statements.push(
      db
        .prepare(
          `INSERT INTO aura_ledger
             (profile_id, cycle_id, kind, delta, aura_before, aura_after, detail, created_at)
           SELECT c.profile_id, c.cycle_id, 'CONTEST', -c.delta,
                  COALESCE((SELECT SUM(delta) FROM aura_ledger WHERE profile_id = c.profile_id), 0),
                  COALESCE((SELECT SUM(delta) FROM aura_ledger WHERE profile_id = c.profile_id), 0) - c.delta,
                  ?, ?
             FROM vouch_contest c
            WHERE c.id = ? AND c.status = 'UPHELD' AND c.decided_at = ?`,
        )
        .bind(JSON.stringify({ contest: contestId, actor }), at, contestId, at),
    )
  }

  try {
    const [decisionResult] = await db.batch(statements)
    if ((decisionResult.meta.changes ?? 0) === 0) {
      return { ok: false, reason: 'ALREADY_DECIDED' }
    }
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: 'ALREADY_DECIDED' }
    throw error
  }

  const updated = (await db
    .prepare(`${SELECT_CONTEST} WHERE c.id = ?`)
    .bind(contestId)
    .first<ContestRow>())!
  return { ok: true, contest: toContest(updated), reversed: decision === 'UPHELD' }
}

/* ── Purchases and vesting (F-081, F-082) ─────────────────────────────── */

type PurchaseRow = {
  id: string
  profile_id: string
  kind: VouchPurchaseKind
  votes: number
  aura: number
  price_cents: number
  currency: string
  status: VouchPurchaseStatus
  quote: string | null
  signature: string | null
  asset: string | null
  created_at: string
  paid_at: string | null
  applied_at: string | null
}

function toPurchase(row: PurchaseRow): VouchPurchase {
  return {
    id: row.id,
    profileId: row.profile_id,
    kind: row.kind,
    votes: row.votes,
    aura: row.aura,
    priceCents: row.price_cents,
    currency: row.currency,
    status: row.status,
    quote: row.quote,
    signature: row.signature,
    asset: row.asset,
    createdAt: row.created_at,
    paidAt: row.paid_at,
    appliedAt: row.applied_at,
  }
}

const PURCHASE_COLUMNS =
  'id, profile_id, kind, votes, aura, price_cents, currency, status, quote, signature, asset, created_at, paid_at, applied_at'

export async function listPurchases(
  db: D1Database,
  profileId: string,
  limit = 20,
): Promise<VouchPurchase[]> {
  const bounded = Math.min(100, Math.max(1, Math.trunc(limit) || 20))
  const { results } = await db
    .prepare(
      `SELECT ${PURCHASE_COLUMNS} FROM aura_purchase
        WHERE profile_id = ? ORDER BY created_at DESC LIMIT ?`,
    )
    .bind(profileId, bounded)
    .all<PurchaseRow>()
  return results.map(toPurchase)
}

export async function findPurchaseById(db: D1Database, id: string): Promise<VouchPurchase | null> {
  const row = await db
    .prepare(`SELECT ${PURCHASE_COLUMNS} FROM aura_purchase WHERE id = ?`)
    .bind(id)
    .first<PurchaseRow>()
  return row ? toPurchase(row) : null
}

/**
 * Creates the record a payment will later be checked against. Nothing here
 * touches Aura: the price was quoted by the server (see `quotePurchase`), and
 * the status says plainly that no money has moved.
 */
export async function insertPurchase(
  db: D1Database,
  input: {
    profileId: string
    kind: VouchPurchaseKind
    votes: number
    aura: number
    priceCents: number
    wallet: string
    quote: Record<string, unknown>
  },
  now = new Date(),
): Promise<VouchPurchase> {
  const id = crypto.randomUUID()
  await db
    .prepare(
      `INSERT INTO aura_purchase
         (id, profile_id, kind, votes, aura, price_cents, status, quote, wallet, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'PENDING_PAYMENT', ?, ?, ?)`,
    )
    .bind(
      id,
      input.profileId,
      input.kind,
      input.votes,
      input.aura,
      input.priceCents,
      JSON.stringify(input.quote),
      input.wallet,
      now.toISOString(),
    )
    .run()
  return (await findPurchaseById(db, id))!
}

export type ApplyPurchaseResult =
  | { ok: true; purchase: VouchPurchase; vesting: VouchVesting | null }
  | {
      ok: false
      reason: 'NOT_FOUND' | 'ALREADY_APPLIED' | 'NOT_PENDING' | 'NO_OPEN_CYCLE' | 'NO_BUDGET'
    }

/**
 * Applies a VERIFIED purchase. This is the only door from money to Aura, and
 * nothing in this wave calls it: payment verification is the existing Solana
 * quote/sign/verify work, and until it lands every purchase stays
 * PENDING_PAYMENT on purpose.
 *
 * - VOTES: adds to the open cycle's budget (`votes_bought`). No open cycle
 *   means the purchase waits -- it is not silently spent on a later one.
 * - VESTING_AURA: creates a vesting row that starts fully provisional. The
 *   Aura enters the ledger only when the window closes.
 */
export async function applyPurchase(
  db: D1Database,
  purchaseId: string,
  proof: { signature: string | null; asset?: string | null },
  now = new Date(),
): Promise<ApplyPurchaseResult> {
  const purchase = await findPurchaseById(db, purchaseId)
  if (!purchase) return { ok: false, reason: 'NOT_FOUND' }
  if (purchase.status === 'APPLIED') return { ok: false, reason: 'ALREADY_APPLIED' }
  if (purchase.status !== 'PENDING_PAYMENT' && purchase.status !== 'PAID') {
    return { ok: false, reason: 'NOT_PENDING' }
  }

  const at = now.toISOString()

  if (purchase.kind === 'VOTES') {
    const cycle = await findOpenCycle(db)
    if (!cycle) return { ok: false, reason: 'NO_OPEN_CYCLE' }

    // The purchase may only be applied if this cycle actually has a budget for
    // this profile -- a profile created after the snapshot has none, and its
    // paid votes must wait for the next cycle rather than vanish.
    const [applied] = await db.batch([
      db
        .prepare(
          `UPDATE aura_purchase
              SET status = 'APPLIED', paid_at = COALESCE(paid_at, ?), applied_at = ?,
                  signature = COALESCE(?, signature), asset = COALESCE(?, asset)
            WHERE id = ? AND status IN ('PENDING_PAYMENT', 'PAID')
              AND EXISTS (
                SELECT 1 FROM vouch_budget WHERE cycle_id = ? AND profile_id = ?
              )`,
        )
        .bind(
          at,
          at,
          proof.signature,
          proof.asset ?? null,
          purchaseId,
          cycle.id,
          purchase.profileId,
        ),
      db
        .prepare(
          `UPDATE vouch_budget SET votes_bought = votes_bought + ?
            WHERE cycle_id = ? AND profile_id = ?
              AND EXISTS (SELECT 1 FROM aura_purchase WHERE id = ? AND status = 'APPLIED')`,
        )
        .bind(purchase.votes, cycle.id, purchase.profileId, purchaseId),
    ])

    if ((applied.meta.changes ?? 0) === 0) {
      const still = await findPurchaseById(db, purchaseId)
      return { ok: false, reason: still?.status === 'APPLIED' ? 'ALREADY_APPLIED' : 'NO_BUDGET' }
    }
    return { ok: true, purchase: (await findPurchaseById(db, purchaseId))!, vesting: null }
  }

  // Vesting Aura. The purchase and its schedule are written together; the
  // schedule starts at zero vested, so even a bug cannot make it instant.
  const vestingId = crypto.randomUUID()
  const endsAt = new Date(now.getTime() + VOUCH_CONFIG.vestingDays * 86_400_000).toISOString()
  try {
    const [updated] = await db.batch([
      db
        .prepare(
          `UPDATE aura_purchase
              SET status = 'APPLIED', paid_at = COALESCE(paid_at, ?), applied_at = ?,
                  signature = COALESCE(?, signature), asset = COALESCE(?, asset)
            WHERE id = ? AND status IN ('PENDING_PAYMENT', 'PAID')`,
        )
        .bind(at, at, proof.signature, proof.asset ?? null, purchaseId),
      db
        .prepare(
          `INSERT INTO aura_vesting
             (id, purchase_id, profile_id, aura, vested, contested, status, starts_at, ends_at, created_at)
           SELECT ?, ?, ?, ?, 0, 0, 'VESTING', ?, ?, ?
            WHERE EXISTS (
              SELECT 1 FROM aura_purchase WHERE id = ? AND status = 'APPLIED' AND applied_at = ?
            )`,
        )
        .bind(
          vestingId,
          purchaseId,
          purchase.profileId,
          purchase.aura,
          at,
          endsAt,
          at,
          purchaseId,
          at,
        ),
    ])
    if ((updated.meta.changes ?? 0) === 0) return { ok: false, reason: 'ALREADY_APPLIED' }
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: 'ALREADY_APPLIED' }
    throw error
  }

  const vesting = await db
    .prepare('SELECT * FROM aura_vesting WHERE id = ?')
    .bind(vestingId)
    .first<VestingRow>()

  return {
    ok: true,
    purchase: (await findPurchaseById(db, purchaseId))!,
    vesting: vesting ? toVesting(vesting) : null,
  }
}

export type RecordPurchasePaymentResult =
  | { ok: true; purchase: VouchPurchase }
  | { ok: false; reason: 'NOT_FOUND' | 'ALREADY_PAID' | 'NOT_PENDING' | 'REPLAYED' }

/**
 * Records a VERIFIED transfer against one purchase: the receipt and the PAID
 * status land in one batch, guarded on the purchase still being pending.
 *
 * The receipt's primary key is the signature, shared with org plan purchases,
 * so the same proof can never pay for two things -- a replay is a constraint
 * violation, not a handler check somebody could forget. Nothing here applies
 * the purchase; `applyPurchase` is the next, separate step.
 */
export async function recordPurchasePayment(
  db: D1Database,
  input: { purchaseId: string; signature: string; lamports: number; wallet: string },
  now = new Date(),
): Promise<RecordPurchasePaymentResult> {
  const purchase = await findPurchaseById(db, input.purchaseId)
  if (!purchase) return { ok: false, reason: 'NOT_FOUND' }
  if (purchase.status === 'PAID' || purchase.status === 'APPLIED') {
    return { ok: false, reason: 'ALREADY_PAID' }
  }
  if (purchase.status !== 'PENDING_PAYMENT') return { ok: false, reason: 'NOT_PENDING' }

  const at = now.toISOString()
  let updatedChanges = 0
  try {
    const [, updated] = await db.batch([
      db
        .prepare(
          `INSERT INTO payment_receipt
             (signature, purpose, reference_id, profile_id, wallet, lamports, price_cents, created_at)
           SELECT ?, 'AURA_PURCHASE', ?, ?, ?, ?, ?, ?
            WHERE EXISTS (
              SELECT 1 FROM aura_purchase WHERE id = ? AND status = 'PENDING_PAYMENT'
            )`,
        )
        .bind(
          input.signature,
          purchase.id,
          purchase.profileId,
          input.wallet,
          input.lamports,
          purchase.priceCents,
          at,
          purchase.id,
        ),
      db
        .prepare(
          `UPDATE aura_purchase SET status = 'PAID', paid_at = ?, signature = ?
            WHERE id = ? AND status = 'PENDING_PAYMENT'`,
        )
        .bind(at, input.signature, purchase.id),
    ])
    updatedChanges = updated.meta.changes ?? 0
  } catch (error) {
    if (isUniqueViolation(error)) {
      const latest = await findPurchaseById(db, purchase.id)
      return {
        ok: false,
        reason:
          latest?.status === 'PAID' || latest?.status === 'APPLIED' ? 'ALREADY_PAID' : 'REPLAYED',
      }
    }
    throw error
  }

  if (updatedChanges === 0) return { ok: false, reason: 'ALREADY_PAID' }
  return { ok: true, purchase: (await findPurchaseById(db, purchase.id))! }
}

/**
 * Retries every PAID purchase that has not applied yet, for one profile.
 *
 * A VOTES purchase can be paid while no cycle is open (or before this profile
 * had a budget row), and the money must not be stranded by that timing. This is
 * called from the vouch read, the same place vesting release is: there is no
 * cron, and a read-triggered retry is the smallest honest substitute. Each
 * application is the same guarded batch as a direct one, so running it often
 * cannot apply twice.
 */
export async function applyPendingPaidPurchases(
  db: D1Database,
  profileId: string,
  now = new Date(),
): Promise<number> {
  const { results } = await db
    .prepare(
      `SELECT id FROM aura_purchase
        WHERE profile_id = ? AND status = 'PAID' ORDER BY created_at`,
    )
    .bind(profileId)
    .all<{ id: string }>()

  let applied = 0
  for (const row of results) {
    const result = await applyPurchase(db, row.id, { signature: null }, now)
    if (result.ok) applied += 1
  }
  return applied
}

type VestingRow = {
  id: string
  purchase_id: string
  profile_id: string
  aura: number
  vested: number
  contested: number
  status: VouchVesting['status']
  starts_at: string
  ends_at: string
  created_at: string
}

function toVesting(row: VestingRow): VouchVesting {
  return {
    id: row.id,
    purchaseId: row.purchase_id,
    profileId: row.profile_id,
    aura: row.aura,
    vested: row.vested,
    contested: row.contested,
    provisional: row.aura - row.vested - row.contested,
    status: row.status,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    createdAt: row.created_at,
  }
}

export async function listVesting(db: D1Database, profileId: string): Promise<VouchVesting[]> {
  const { results } = await db
    .prepare('SELECT * FROM aura_vesting WHERE profile_id = ? ORDER BY created_at DESC LIMIT 50')
    .bind(profileId)
    .all<VestingRow>()
  return results.map(toVesting)
}

/** Aura that is visible but not settled yet -- the provisional number. */
export async function provisionalAura(db: D1Database, profileId: string): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(aura - vested - contested), 0) AS provisional
         FROM aura_vesting WHERE profile_id = ? AND status = 'VESTING'`,
    )
    .bind(profileId)
    .first<{ provisional: number }>()
  return row?.provisional ?? 0
}

/**
 * Settles every vesting schedule whose window has closed.
 *
 * Each row is its own batch: the ledger insert is guarded on the row still
 * being VESTING and due, and computes its running balance in SQL, so a
 * concurrent release of the same row writes nothing. Returns how many rows
 * settled.
 */
export async function releaseDueVesting(db: D1Database, now = new Date()): Promise<number> {
  const at = now.toISOString()
  const { results } = await db
    .prepare(
      `SELECT id, profile_id, aura, vested, contested
         FROM aura_vesting WHERE status = 'VESTING' AND ends_at <= ?`,
    )
    .bind(at)
    .all<{ id: string; profile_id: string; aura: number; vested: number; contested: number }>()

  let released = 0
  for (const row of results) {
    const delta = row.aura - row.vested - row.contested
    if (delta <= 0) {
      await db
        .prepare(
          `UPDATE aura_vesting SET status = CASE WHEN contested > 0 THEN 'CONTESTED' ELSE 'VESTED' END
            WHERE id = ? AND status = 'VESTING' AND ends_at <= ?`,
        )
        .bind(row.id, at)
        .run()
      continue
    }

    const [, updated] = await db.batch([
      db
        .prepare(
          `INSERT INTO aura_ledger
             (profile_id, cycle_id, kind, delta, aura_before, aura_after, detail, created_at)
           SELECT ?, NULL, 'VESTING', ?,
                  COALESCE((SELECT SUM(delta) FROM aura_ledger WHERE profile_id = ?), 0),
                  COALESCE((SELECT SUM(delta) FROM aura_ledger WHERE profile_id = ?), 0) + ?,
                  ?, ?
            WHERE EXISTS (
              SELECT 1 FROM aura_vesting WHERE id = ? AND status = 'VESTING' AND ends_at <= ?
            )`,
        )
        .bind(
          row.profile_id,
          delta,
          row.profile_id,
          row.profile_id,
          delta,
          JSON.stringify({ vesting: row.id }),
          at,
          row.id,
          at,
        ),
      db
        .prepare(
          `UPDATE aura_vesting
              SET vested = aura - contested,
                  status = CASE WHEN contested > 0 THEN 'CONTESTED' ELSE 'VESTED' END
            WHERE id = ? AND status = 'VESTING' AND ends_at <= ?`,
        )
        .bind(row.id, at),
    ])
    released += updated.meta.changes ?? 0
  }

  return released
}

/* ── Ledger reads ────────────────────────────────────────────────────── */

export async function listLedger(
  db: D1Database,
  profileId: string,
  limit = 50,
): Promise<AuraLedgerEntry[]> {
  const bounded = Math.min(200, Math.max(1, Math.trunc(limit) || 50))
  const { results } = await db
    .prepare('SELECT * FROM aura_ledger WHERE profile_id = ? ORDER BY id DESC LIMIT ?')
    .bind(profileId, bounded)
    .all<{
      id: number
      profile_id: string
      cycle_id: string | null
      kind: AuraLedgerEntry['kind']
      delta: number
      aura_before: number
      aura_after: number
      detail: string | null
      created_at: string
    }>()

  return results.map((row) => ({
    id: row.id,
    profileId: row.profile_id,
    cycleId: row.cycle_id,
    kind: row.kind,
    delta: row.delta,
    auraBefore: row.aura_before,
    auraAfter: row.aura_after,
    detail: row.detail,
    createdAt: row.created_at,
  }))
}
