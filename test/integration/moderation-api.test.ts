/**
 * Moderation end to end against real D1: reports, blocks, the admin queue, the
 * audit row and the schema constraints that back them.
 *
 * The audit's *decision* (which requests count) is pure and pinned in
 * `test/unit/moderation-validation.test.ts`; what is exercised here is the row
 * it writes, composed exactly as middleware composes it. Middleware itself
 * needs a running Astro Worker, so it is not called directly.
 */

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  handleBlockProfile,
  handleCreateReport,
  handleDecideReport,
  handleListAdminAudit,
  handleListBlocks,
  handleListReports,
  handleUnblockProfile,
} from '../../src/lib/api/moderation'
import { handleSearchProfiles } from '../../src/lib/api/search'
import { insertProfile, type Profile } from '../../src/lib/db/profile'
import { writeAdminAudit } from '../../src/lib/db/moderation'
import { adminAuditEntry } from '../../src/lib/moderation/audit'
import {
  expectStatus,
  jsonRequest,
  post,
  truncate,
  type ApiErrorBody,
} from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const ALICE = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const BOB = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'
/** Never gets a profile: proves the 403 branch. */
const CAROL = '4Nd1mBQtrMJVYVfKf2v8yiYvNGrPxVPRnDqbXQ9LxpXo'

let session: ReturnType<typeof createSessionFixture>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const seed = async (handle: string, ownerId: string | null = null): Promise<Profile> => {
  const result = await insertProfile(
    db(),
    { handle, kind: 'USER', displayName: handle.toUpperCase(), joinedOn: '2026-01-01' },
    ownerId,
  )
  if (!result.ok) throw new Error(`could not seed ${handle}`)
  return result.profile
}

const report = async (wallet: string, body: unknown) =>
  handleCreateReport(db(), post(body, await headersFor(wallet)), session.config)

type ReportView = {
  id: string
  subjectHandle: string
  reporterHandle: string | null
  reason: string
  note: string | null
  status: string
  resolvedBy: string | null
  resolution: string | null
}

type SearchBody = { results: { handle: string }[]; total: number }

const ADMIN_URL = 'https://giftro.fun/api/admin/moderation/reports'
const AUDIT_URL = 'https://giftro.fun/api/admin/moderation/audit'

beforeEach(async () => {
  // No FK reaches admin_audit, and the moderation rows go before the profiles
  // they point at (the FK would cascade, but being explicit keeps the order
  // readable).
  await db().batch([
    db().prepare('DELETE FROM admin_audit'),
    db().prepare('DELETE FROM block'),
    db().prepare('DELETE FROM report'),
  ])
  await truncate(db())
})

describe('POST /api/report', () => {
  beforeEach(async () => {
    await seed('alice', ALICE)
    await seed('bob', BOB)
  })

  it('requires a session', async () => {
    const response = await handleCreateReport(
      db(),
      post({ handle: 'bob', reason: 'SPAM' }),
      session.config,
    )
    expect(response.status).toBe(401)
  })

  it('requires the wallet to own a profile', async () => {
    const response = await handleCreateReport(
      db(),
      post({ handle: 'bob', reason: 'SPAM' }, await headersFor(CAROL)),
      session.config,
    )
    expect(response.status).toBe(403)
  })

  it('404s an unknown subject', async () => {
    expect((await report(ALICE, { handle: 'nobody', reason: 'SPAM' })).status).toBe(404)
  })

  it('refuses reporting yourself', async () => {
    const response = await report(ALICE, { handle: 'alice', reason: 'SPAM' })
    expect(response.status).toBe(422)
    const body = await expectStatus<ApiErrorBody>(response, 422)
    expect(body.error.fields).toContainEqual({ field: 'handle', reason: 'SELF' })
  })

  it('rejects an unknown reason and an over-long note', async () => {
    expect((await report(ALICE, { handle: 'bob', reason: 'BORING' })).status).toBe(422)
    expect(
      (await report(ALICE, { handle: 'bob', reason: 'SPAM', note: 'x'.repeat(1001) })).status,
    ).toBe(422)
  })

  it('accepts one open report per pair and refuses a duplicate', async () => {
    const created = await expectStatus<ReportView>(
      await report(ALICE, { handle: 'bob', reason: 'SPAM', note: 'posted a scam' }),
      201,
    )
    expect(created).toMatchObject({
      subjectHandle: 'bob',
      reason: 'SPAM',
      note: 'posted a scam',
      status: 'OPEN',
    })
    // The reporter is the caller; the response never echoes them back, so no
    // identity can travel from a report to the profile it names.
    expect((created as unknown as Record<string, unknown>).reporterHandle).toBeUndefined()

    const duplicate = await expectStatus<ApiErrorBody>(
      await report(ALICE, { handle: 'bob', reason: 'ABUSE' }),
      409,
    )
    expect(duplicate.error.code).toBe('ALREADY_EXISTS')

    // Another reporter is another report, even about the same profile.
    expect((await report(BOB, { handle: 'alice', reason: 'HARASSMENT' })).status).toBe(201)
  })

  it('allows a new report once the earlier one is decided', async () => {
    const first = await expectStatus<ReportView>(
      await report(ALICE, { handle: 'bob', reason: 'SPAM' }),
      201,
    )
    await expectStatus(
      await handleDecideReport(
        db(),
        first.id,
        post({ decision: 'DISMISS' }),
        'admin@giftro.fun',
      ),
      200,
    )

    expect((await report(ALICE, { handle: 'bob', reason: 'SPAM' })).status).toBe(201)
  })
})

describe('the admin moderation queue', () => {
  beforeEach(async () => {
    await seed('alice', ALICE)
    await seed('bob', BOB)
  })

  it('lists reports joined to both ends and filters by status', async () => {
    await report(ALICE, { handle: 'bob', reason: 'ABUSE', note: 'mean' })

    const all = await expectStatus<{ reports: ReportView[] }>(
      await handleListReports(db(), new URL(ADMIN_URL)),
      200,
    )
    expect(all.reports).toHaveLength(1)
    expect(all.reports[0]).toMatchObject({
      subjectHandle: 'bob',
      reporterHandle: 'alice',
      reason: 'ABUSE',
      note: 'mean',
      status: 'OPEN',
    })

    const resolved = await expectStatus<{ reports: ReportView[] }>(
      await handleListReports(db(), new URL(`${ADMIN_URL}?status=RESOLVED`)),
      200,
    )
    expect(resolved.reports).toEqual([])

    expect((await handleListReports(db(), new URL(`${ADMIN_URL}?status=MAYBE`))).status).toBe(422)
  })

  it('decides a report exactly once, recording the admin and the outcome', async () => {
    const created = await expectStatus<ReportView>(
      await report(ALICE, { handle: 'bob', reason: 'SPAM' }),
      201,
    )

    const decided = await expectStatus<ReportView>(
      await handleDecideReport(
        db(),
        created.id,
        post({ decision: 'RESOLVE', resolution: 'Warned the owner.' }),
        'admin@giftro.fun',
      ),
      200,
    )
    expect(decided).toMatchObject({
      status: 'RESOLVED',
      resolvedBy: 'admin@giftro.fun',
      resolution: 'Warned the owner.',
    })

    // The second decision changes no rows: the report is no longer OPEN.
    expect(
      (
        await handleDecideReport(
          db(),
          created.id,
          post({ decision: 'DISMISS' }),
          'admin@giftro.fun',
        )
      ).status,
    ).toBe(409)

    expect(
      (
        await handleDecideReport(
          db(),
          'no-such-report',
          post({ decision: 'RESOLVE' }),
          'admin@giftro.fun',
        )
      ).status,
    ).toBe(404)
  })

  it('validates the decision body before touching the row', async () => {
    const created = await expectStatus<ReportView>(
      await report(ALICE, { handle: 'bob', reason: 'SPAM' }),
      201,
    )
    expect(
      (await handleDecideReport(db(), created.id, post({ decision: 'NUKE' }), null)).status,
    ).toBe(422)
  })
})

describe('blocking', () => {
  beforeEach(async () => {
    await seed('alice', ALICE)
    await seed('bob', BOB)
  })

  const searchAs = async (wallet: string | null, query: string): Promise<string[]> => {
    const request = new Request(`https://giftro.fun/api/search?q=${encodeURIComponent(query)}`, {
      headers: wallet ? await headersFor(wallet) : {},
    })
    const response = wallet
      ? await handleSearchProfiles(db(), request, session.config)
      : await handleSearchProfiles(db(), request)
    return (await expectStatus<SearchBody>(response, 200)).results.map((hit) => hit.handle)
  }

  it('hides the blocked profile from the blocker only', async () => {
    expect(await searchAs(ALICE, 'bob')).toContain('bob')
    expect(await searchAs(null, 'bob')).toContain('bob')

    expect(
      (await handleBlockProfile(db(), post({ handle: 'bob' }, await headersFor(ALICE)), session.config))
        .status,
    ).toBe(200)

    expect(await searchAs(ALICE, 'bob')).not.toContain('bob')
    // One direction by design: the blocked profile and anonymous visitors see
    // exactly what they saw before. Blocking is not a privacy boundary.
    expect(await searchAs(BOB, 'bob')).toContain('bob')
    expect(await searchAs(null, 'bob')).toContain('bob')

    expect(
      (
        await handleUnblockProfile(
          db(),
          jsonRequest('DELETE', { handle: 'bob' }, await headersFor(ALICE)),
          session.config,
        )
      ).status,
    ).toBe(204)
    expect(await searchAs(ALICE, 'bob')).toContain('bob')
  })

  it('is idempotent, lists what is blocked, and refuses blocking yourself', async () => {
    const headers = await headersFor(ALICE)

    expect((await handleBlockProfile(db(), post({ handle: 'bob' }, headers), session.config)).status).toBe(200)
    expect((await handleBlockProfile(db(), post({ handle: 'bob' }, headers), session.config)).status).toBe(200)

    const list = await expectStatus<{ blocked: { handle: string }[] }>(
      await handleListBlocks(
        db(),
        new Request('https://giftro.fun/api/block', { headers }),
        session.config,
      ),
      200,
    )
    expect(list.blocked.map((entry) => entry.handle)).toEqual(['bob'])

    expect(
      (await handleBlockProfile(db(), post({ handle: 'alice' }, headers), session.config)).status,
    ).toBe(422)
  })

  it('requires a session and an owned profile', async () => {
    expect(
      (
        await handleListBlocks(
          db(),
          new Request('https://giftro.fun/api/block'),
          session.config,
        )
      ).status,
    ).toBe(401)

    expect(
      (
        await handleBlockProfile(
          db(),
          post({ handle: 'bob' }, await headersFor(CAROL)),
          session.config,
        )
      ).status,
    ).toBe(403)
  })
})

describe('admin audit', () => {
  it('writes a row for a privileged write but not for a GET or a public write', async () => {
    // Exactly the composition middleware does: decide (pure), then write.
    const simulate = async (method: string, pathname: string, status: number) => {
      const entry = adminAuditEntry({ method, pathname, status, actor: 'admin@giftro.fun' })
      if (entry) await writeAdminAudit(db(), entry)
    }

    await simulate('POST', '/api/admin/blog-post/one', 200)
    await simulate('GET', '/api/admin/stats', 200)
    await simulate('POST', '/api/report', 201)

    const { entries } = await expectStatus<{ entries: { action: string; subject: string; actor: string }[] }>(
      await handleListAdminAudit(db(), new URL(AUDIT_URL)),
      200,
    )

    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      actor: 'admin@giftro.fun',
      action: 'POST',
      subject: '/api/admin/blog-post/one',
    })
  })

  it('lists newest first and bounds the limit', async () => {
    await writeAdminAudit(
      db(),
      { actor: 'a@giftro.fun', action: 'POST', subject: '/api/admin/one', detail: null },
      '2026-01-01T00:00:00.000Z',
    )
    await writeAdminAudit(
      db(),
      { actor: 'b@giftro.fun', action: 'DELETE', subject: '/api/admin/two', detail: null },
      '2026-01-02T00:00:00.000Z',
    )

    const { entries } = await expectStatus<{ entries: { subject: string }[] }>(
      await handleListAdminAudit(db(), new URL(AUDIT_URL)),
      200,
    )
    expect(entries.map((entry) => entry.subject)).toEqual(['/api/admin/two', '/api/admin/one'])

    expect((await handleListAdminAudit(db(), new URL(`${AUDIT_URL}?limit=nope`))).status).toBe(422)
  })
})

describe('0014 schema', () => {
  const insertReport = (
    id: string,
    subjectId: string,
    reporterId: string | null,
    { status = 'OPEN', resolvedAt = null as string | null, reason = 'SPAM' } = {},
  ) =>
    db()
      .prepare(
        `INSERT INTO report (
           id, subject_profile_id, reporter_profile_id, reason, status, created_at, resolved_at
         ) VALUES (?, ?, ?, ?, ?, '2026-01-01', ?)`,
      )
      .bind(id, subjectId, reporterId, reason, status, resolvedAt)
      .run()

  const insertBlock = (ownerId: string, blockedId: string) =>
    db()
      .prepare(
        `INSERT INTO block (owner_profile_id, blocked_profile_id, created_at)
         VALUES (?, ?, '2026-01-01')`,
      )
      .bind(ownerId, blockedId)
      .run()

  it('enforces one OPEN report per reporter and subject', async () => {
    const alice = await seed('alice', ALICE)
    const bob = await seed('bob', BOB)

    await insertReport('r1', bob.id, alice.id)
    await expect(insertReport('r2', bob.id, alice.id)).rejects.toThrow(/UNIQUE/i)

    // Not OPEN is not "open": a decided report does not block a new one.
    await insertReport('r3', bob.id, alice.id, {
      status: 'RESOLVED',
      resolvedAt: '2026-01-02',
    })
  })

  it('rejects an unknown reason, an unknown status and an inconsistent decision', async () => {
    const alice = await seed('alice', ALICE)
    const bob = await seed('bob', BOB)

    await expect(insertReport('bad-reason', bob.id, alice.id, { reason: 'BORED' })).rejects.toThrow(
      /CHECK/i,
    )
    await expect(
      insertReport('bad-status', bob.id, alice.id, { status: 'MAYBE' }),
    ).rejects.toThrow(/CHECK/i)
    // RESOLVED with no resolved_at contradicts the row's own CHECK.
    await expect(
      insertReport('no-time', bob.id, alice.id, { status: 'RESOLVED' }),
    ).rejects.toThrow(/CHECK/i)
  })

  it('cascades a report from its subject and keeps it when the reporter goes', async () => {
    const alice = await seed('alice', ALICE)
    const bob = await seed('bob', BOB)
    await insertReport('r1', bob.id, alice.id)

    // The reporter deletes their profile: the evidence stays, the identity does not.
    await db().prepare('DELETE FROM profile WHERE id = ?').bind(alice.id).run()
    const kept = await db()
      .prepare('SELECT reporter_profile_id FROM report WHERE id = ?')
      .bind('r1')
      .first<{ reporter_profile_id: string | null }>()
    expect(kept?.reporter_profile_id).toBeNull()

    // The subject deletes theirs: nothing is left to moderate.
    await db().prepare('DELETE FROM profile WHERE id = ?').bind(bob.id).run()
    expect(
      (await db().prepare('SELECT COUNT(*) AS n FROM report').first<{ n: number }>())?.n,
    ).toBe(0)
  })

  it('dedupes a block pair, refuses self-block, and cascades from either end', async () => {
    const alice = await seed('alice', ALICE)
    const bob = await seed('bob', BOB)

    await insertBlock(alice.id, bob.id)
    await expect(insertBlock(alice.id, bob.id)).rejects.toThrow(/UNIQUE|PRIMARY/i)
    await expect(insertBlock(alice.id, alice.id)).rejects.toThrow(/CHECK/i)

    await db().prepare('DELETE FROM profile WHERE id = ?').bind(bob.id).run()
    expect(
      (await db().prepare('SELECT COUNT(*) AS n FROM block').first<{ n: number }>())?.n,
    ).toBe(0)
  })
})
