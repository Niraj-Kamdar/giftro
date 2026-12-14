/**
 * The trust-and-safety writes against real D1: reclaim eligibility and the
 * rename it performs, impersonation outcomes, evidence links, the sanctions
 * seam (including fail-closed), the retention sweep, and the schema that backs
 * them (0023).
 *
 * The pure rules are pinned in `test/unit/trust-policy.test.ts`; this suite is
 * about what they actually do to rows.
 */

import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  handleAddReportEvidence,
  handleAddSanctions,
  handleDecideReport,
  handleListSanctions,
  handleReclaim,
  handleReclaimPreview,
  handleRemoveSanctions,
  handleRunRetention,
} from '../../src/lib/api/moderation'
import {
  findProfileByHandle,
  insertProfile,
  isHandleTaken,
  type Profile,
} from '../../src/lib/db/profile'
import { insertReport, runRetentionSweep, screenAddress } from '../../src/lib/db/moderation'
import { insertNotification, listNotificationOutbox } from '../../src/lib/notification/store'
import { expectStatus, post, truncate, type ApiErrorBody } from '../helpers/api'

const db = () => env.DB
const ADMIN = 'admin@giftro.fun'

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const OTHER_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

const seed = async (
  handle: string,
  options: {
    ownerId?: string | null
    kind?: 'USER' | 'ORG'
    updatedAt?: string
    verified?: boolean
    minted?: boolean
  } = {},
): Promise<Profile> => {
  const result = await insertProfile(
    db(),
    {
      handle,
      kind: options.kind ?? 'USER',
      displayName: handle.toUpperCase(),
      joinedOn: '2026-01-01',
    },
    options.ownerId ?? null,
  )
  if (!result.ok) throw new Error(`could not seed ${handle}: ${result.reason}`)

  const writes: D1PreparedStatement[] = []
  if (options.updatedAt) {
    writes.push(
      db()
        .prepare('UPDATE profile SET updated_at = ? WHERE id = ?')
        .bind(options.updatedAt, result.profile.id),
    )
  }
  if (options.verified) {
    writes.push(
      db().prepare('UPDATE profile SET verified = 1 WHERE id = ?').bind(result.profile.id),
    )
  }
  if (options.minted) {
    writes.push(
      db()
        .prepare(
          `UPDATE profile
              SET mint_asset = ?, mint_signature = 'sig', minted_at = ?
            WHERE id = ?`,
        )
        .bind(`asset-${handle}`, new Date().toISOString(), result.profile.id),
    )
  }
  if (writes.length > 0) await db().batch(writes)

  return result.profile
}

const count = async (sql: string, ...binds: unknown[]): Promise<number> =>
  (
    await db()
      .prepare(sql)
      .bind(...binds)
      .first<{ n: number }>()
  )?.n ?? 0

const preview = async (handle: string) =>
  handleReclaimPreview(db(), new URL(`https://giftro.fun/api/admin/reclaim?handle=${handle}`))

const reclaim = (handle: string, reason: string) =>
  handleReclaim(db(), post({ handle, reason }), ADMIN)

beforeEach(async () => {
  // New tables first: handle_reclaim references profile and report; the
  // notification/outbox pair goes before the profiles cascade.
  await db().batch([
    db().prepare('DELETE FROM handle_reclaim'),
    db().prepare('DELETE FROM sanctions_screen'),
    db().prepare('DELETE FROM sanctions_list'),
    db().prepare('DELETE FROM admin_audit'),
    db().prepare('DELETE FROM notification_outbox'),
    db().prepare('DELETE FROM notification'),
    db().prepare('DELETE FROM report'),
  ])
  await truncate(db())
})

describe('handle reclaim', () => {
  it('previews every reason with the same sentences the action returns', async () => {
    await seed('sleepy', { updatedAt: daysAgo(400) })

    const body = await expectStatus<{
      profile: { handle: string; quests: number }
      assessments: { reason: string; eligible: boolean; message?: string }[]
    }>(await preview('sleepy'), 200)

    expect(body.profile.handle).toBe('sleepy')
    expect(body.assessments.map((entry) => entry.reason)).toEqual([
      'DORMANT',
      'SQUATTING',
      'IMPERSONATION',
    ])
    const impersonation = body.assessments.find((entry) => entry.reason === 'IMPERSONATION')!
    expect(impersonation.eligible).toBe(false)
    expect(impersonation.message).toMatch(/No open impersonation report/)

    expect((await preview('nobody')).status).toBe(404)
    expect((await preview('')).status).toBe(422)
  })

  it('renames a dormant incumbent, frees the handle, and leaves no alias behind', async () => {
    const profile = await seed('sleepy', { ownerId: WALLET, updatedAt: daysAgo(400) })

    const body = await expectStatus<{ profile: { handle: string } }>(
      await reclaim('sleepy', 'DORMANT'),
      200,
    )
    expect(body.profile.handle).toMatch(/^sleepy-r[0-9a-f]{6}$/)

    // The handle is free: no profile and no alias shadows it.
    expect(await findProfileByHandle(db(), 'sleepy')).toBeNull()
    expect(await isHandleTaken(db(), 'sleepy')).toBe(false)
    expect(await count('SELECT COUNT(*) AS n FROM handle_alias WHERE handle = ?', 'sleepy')).toBe(0)

    // The incumbent still exists, under the alias.
    const moved = await findProfileByHandle(db(), body.profile.handle)
    expect(moved?.id).toBe(profile.id)

    const ledger = await db()
      .prepare('SELECT * FROM handle_reclaim WHERE profile_id = ?')
      .bind(profile.id)
      .first<{ handle: string; new_handle: string; reason: string; actor: string }>()
    expect(ledger).toMatchObject({
      handle: 'sleepy',
      new_handle: body.profile.handle,
      reason: 'DORMANT',
      actor: ADMIN,
    })

    const notice = await db()
      .prepare('SELECT kind, title FROM notification WHERE profile_id = ?')
      .bind(profile.id)
      .first<{ kind: string; title: string }>()
    expect(notice?.kind).toBe('HANDLE_RECLAIMED')
    expect(notice?.title).toContain('sleepy')
  })

  it('refuses a profile that is not eligible and writes nothing', async () => {
    await seed('fresh', { updatedAt: new Date().toISOString() })

    const body = await expectStatus<ApiErrorBody>(await reclaim('fresh', 'DORMANT'), 409)
    expect(body.error.code).toBe('FORBIDDEN')
    expect(body.error.message).toMatch(/Not dormant/)

    expect((await findProfileByHandle(db(), 'fresh'))?.handle).toBe('fresh')
    expect(await count('SELECT COUNT(*) AS n FROM handle_reclaim')).toBe(0)
  })

  it('never touches an org, a verified profile or a minted dormant one', async () => {
    await seed('an-org', { kind: 'ORG', updatedAt: daysAgo(400) })
    await seed('trusted', { verified: true, updatedAt: daysAgo(400) })
    await seed('minted', { minted: true, updatedAt: daysAgo(400) })

    expect((await reclaim('an-org', 'DORMANT')).status).toBe(409)
    expect((await reclaim('trusted', 'DORMANT')).status).toBe(409)
    expect((await reclaim('minted', 'DORMANT')).status).toBe(409)

    expect(await count('SELECT COUNT(*) AS n FROM handle_reclaim')).toBe(0)
    expect(await findProfileByHandle(db(), 'an-org')).not.toBeNull()
  })

  it('rate-limits a second reclaim of the same profile', async () => {
    const profile = await seed('repeat', { updatedAt: daysAgo(400) })
    const first = await expectStatus<{ profile: { handle: string } }>(
      await reclaim('repeat', 'DORMANT'),
      200,
    )

    // An impersonation report would normally make it eligible; the cooldown wins.
    await insertReport(db(), {
      subjectProfileId: profile.id,
      reporterProfileId: (await seed('witness')).id,
      reason: 'IMPERSONATION',
      note: null,
      evidence: [],
    })

    const body = await expectStatus<ApiErrorBody>(
      await reclaim(first.profile.handle, 'IMPERSONATION'),
      409,
    )
    expect(body.error.message).toMatch(/already reclaimed/)
  })

  it('needs an open impersonation report for the impersonation reason', async () => {
    const impostor = await seed('impostor', { updatedAt: new Date().toISOString() })
    const witness = await seed('witness')

    expect((await reclaim('impostor', 'IMPERSONATION')).status).toBe(409)

    await insertReport(db(), {
      subjectProfileId: impostor.id,
      reporterProfileId: witness.id,
      reason: 'IMPERSONATION',
      note: 'claims to be the real one',
      evidence: ['https://example.com/proof'],
    })

    expect((await reclaim('impostor', 'IMPERSONATION')).status).toBe(200)
  })
})

describe('impersonation review', () => {
  const openReport = async (reason: 'IMPERSONATION' | 'SPAM' = 'IMPERSONATION', suffix = '') => {
    // Handles are a single namespace, so a test opening two reports needs two
    // pairs of profiles. The second pair is ownerless: one wallet may own only
    // one profile (0029), and an owner is irrelevant to filing a report.
    const reporter = await seed(`alice${suffix}`, { ownerId: suffix ? null : WALLET })
    const subject = await seed(`bob${suffix}`, { ownerId: suffix ? null : OTHER_WALLET })
    const result = await insertReport(db(), {
      subjectProfileId: subject.id,
      reporterProfileId: reporter.id,
      reason,
      note: 'pretends to be bob',
      evidence: ['https://example.com/proof'],
    })
    if (!result.ok) throw new Error('could not file the report')
    return { report: result.report, reporter, subject }
  }

  const decide = (id: string, body: unknown) => handleDecideReport(db(), id, post(body), ADMIN)

  it('requires an outcome for impersonation and forbids one for other reasons', async () => {
    const impersonation = await openReport('IMPERSONATION', '1')
    const spam = await openReport('SPAM', '2')

    expect((await decide(impersonation.report.id, { decision: 'RESOLVE' })).status).toBe(422)
    expect((await decide(spam.report.id, { decision: 'RESOLVE', outcome: 'DISMISS' })).status).toBe(
      422,
    )
    // A RESOLVE decision and a DISMISS outcome contradict each other.
    expect(
      (await decide(impersonation.report.id, { decision: 'RESOLVE', outcome: 'DISMISS' })).status,
    ).toBe(422)
  })

  it('resolves VERIFY_REAL with the outcome recorded and the reporter told', async () => {
    const { report, reporter } = await openReport()

    const body = await expectStatus<{ status: string; outcome: string; resolvedBy: string }>(
      await decide(report.id, { decision: 'RESOLVE', outcome: 'VERIFY_REAL' }),
      200,
    )
    expect(body).toMatchObject({
      status: 'RESOLVED',
      outcome: 'VERIFY_REAL',
      resolvedBy: ADMIN,
    })

    const notice = await db()
      .prepare('SELECT kind, body FROM notification WHERE profile_id = ?')
      .bind(reporter.id)
      .first<{ kind: string; body: string }>()
    expect(notice?.kind).toBe('IMPERSONATION_REVIEW')
    expect(notice?.body).toMatch(/real one/)

    // A decision is final.
    expect((await decide(report.id, { decision: 'DISMISS', outcome: 'DISMISS' })).status).toBe(409)
  })

  it('records REQUEST_CHANGE and notifies the subject', async () => {
    const { report, subject } = await openReport()

    const body = await expectStatus<{ status: string; outcome: string }>(
      await decide(report.id, {
        decision: 'RESOLVE',
        outcome: 'REQUEST_CHANGE',
        resolution: 'rename the display name',
      }),
      200,
    )
    expect(body).toMatchObject({ status: 'RESOLVED', outcome: 'REQUEST_CHANGE' })

    const notice = await db()
      .prepare('SELECT kind FROM notification WHERE profile_id = ? AND kind = ?')
      .bind(subject.id, 'IMPERSONATION_REVIEW')
      .first<{ kind: string }>()
    expect(notice?.kind).toBe('IMPERSONATION_REVIEW')
  })

  it('renames the impostor on RENAME and links the ledger row to the report', async () => {
    const { report, subject } = await openReport()

    const body = await expectStatus<{ status: string; outcome: string }>(
      await decide(report.id, { decision: 'RESOLVE', outcome: 'RENAME' }),
      200,
    )
    expect(body).toMatchObject({ status: 'RESOLVED', outcome: 'RENAME' })

    const renamed = await findProfileByHandle(db(), 'bob')
    expect(renamed).toBeNull()
    expect(await isHandleTaken(db(), 'bob')).toBe(false)

    const ledger = await db()
      .prepare('SELECT report_id, profile_id FROM handle_reclaim WHERE handle = ?')
      .bind('bob')
      .first<{ report_id: string; profile_id: string }>()
    expect(ledger).toMatchObject({ report_id: report.id, profile_id: subject.id })

    const notice = await db()
      .prepare('SELECT kind FROM notification WHERE profile_id = ?')
      .bind(subject.id)
      .first<{ kind: string }>()
    expect(notice?.kind).toBe('HANDLE_RECLAIMED')
  })

  it('dismisses without touching anything', async () => {
    const { report, subject } = await openReport()

    const body = await expectStatus<{ status: string; outcome: string }>(
      await decide(report.id, { decision: 'DISMISS', outcome: 'DISMISS' }),
      200,
    )
    expect(body).toMatchObject({ status: 'DISMISSED', outcome: 'DISMISS' })
    expect((await findProfileByHandle(db(), 'bob'))?.id).toBe(subject.id)
  })

  it('appends evidence links once, validates them, and stops at a decision', async () => {
    const { report } = await openReport()

    const appended = await expectStatus<{ evidence: string[] }>(
      await handleAddReportEvidence(db(), report.id, post({ url: 'https://x.com/bob/status/1' })),
      200,
    )
    expect(appended.evidence).toEqual(['https://example.com/proof', 'https://x.com/bob/status/1'])

    // Same link again: the list is a set.
    const again = await expectStatus<{ evidence: string[] }>(
      await handleAddReportEvidence(db(), report.id, post({ url: 'https://x.com/bob/status/1' })),
      200,
    )
    expect(again.evidence).toHaveLength(2)

    expect(
      (await handleAddReportEvidence(db(), report.id, post({ url: 'javascript:alert(1)' }))).status,
    ).toBe(422)

    await decide(report.id, { decision: 'DISMISS', outcome: 'DISMISS' })
    expect(
      (await handleAddReportEvidence(db(), report.id, post({ url: 'https://example.com/late' })))
        .status,
    ).toBe(409)
  })
})

describe('sanctions screening', () => {
  it('allows a clean wallet, denies a listed one, and logs both', async () => {
    expect(await screenAddress(db(), WALLET)).toEqual({ allowed: true })

    const entry = await expectStatus<{ address: string; source: string }>(
      await handleAddSanctions(
        db(),
        post({ address: WALLET, source: 'OFAC SDN', reason: 'test designation' }),
        ADMIN,
      ),
      201,
    )
    expect(entry).toMatchObject({ address: WALLET, source: 'OFAC SDN' })

    expect(await screenAddress(db(), WALLET)).toEqual({
      allowed: false,
      reason: 'LISTED',
      source: 'OFAC SDN',
    })

    const decisions = await db()
      .prepare('SELECT decision, matched_source FROM sanctions_screen ORDER BY id')
      .all<{ decision: string; matched_source: string | null }>()
    expect(decisions.results.map((row) => row.decision)).toEqual(['ALLOW', 'DENY'])
    expect(decisions.results[1].matched_source).toBe('OFAC SDN')

    const listed = await expectStatus<{ entries: { address: string }[] }>(
      await handleListSanctions(db()),
      200,
    )
    expect(listed.entries.map((row) => row.address)).toEqual([WALLET])

    expect((await handleRemoveSanctions(db(), WALLET)).status).toBe(204)
    expect(await screenAddress(db(), WALLET)).toEqual({ allowed: true })
    expect((await handleRemoveSanctions(db(), WALLET)).status).toBe(404)
  })

  it('rejects an implausible address', async () => {
    const body = await expectStatus<ApiErrorBody>(
      await handleAddSanctions(db(), post({ address: 'nope', source: 'MANUAL' }), ADMIN),
      422,
    )
    expect(body.error.fields).toContainEqual({ field: 'address', reason: 'INVALID' })
  })

  it('fails closed when the list cannot be read', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const broken = {
      prepare: () => ({
        bind: () => ({
          first: () => Promise.reject(new Error('D1 unavailable')),
          run: () => Promise.reject(new Error('D1 unavailable')),
        }),
      }),
    } as unknown as D1Database

    expect(await screenAddress(broken, WALLET)).toEqual({
      allowed: false,
      reason: 'UNAVAILABLE',
      source: null,
    })

    error.mockRestore()
    warn.mockRestore()
  })
})

describe('retention sweep', () => {
  it('deletes only rows past their period, and never pending mail', async () => {
    const profile = await seed('keeper')
    const old = '2000-01-01T00:00:00.000Z'
    const recent = new Date().toISOString()
    const today = recent.slice(0, 10)

    await db().batch([
      db()
        .prepare(
          `INSERT INTO profile_analytics
             (profile_id, kind, day, visitor_hash, referrer_host, target_host, created_at)
           VALUES (?, 'VIEW', ?, 'old', NULL, '', ?)`,
        )
        .bind(profile.id, '2000-01-01', old),
      db()
        .prepare(
          `INSERT INTO profile_analytics
             (profile_id, kind, day, visitor_hash, referrer_host, target_host, created_at)
           VALUES (?, 'VIEW', ?, 'new', NULL, '', ?)`,
        )
        .bind(profile.id, today, recent),
      db()
        .prepare(
          `INSERT INTO admin_audit (actor, action, subject, detail, created_at)
           VALUES ('a', 'POST', '/api/admin/old', NULL, ?)`,
        )
        .bind(old),
      db()
        .prepare(
          `INSERT INTO admin_audit (actor, action, subject, detail, created_at)
           VALUES ('a', 'POST', '/api/admin/new', NULL, ?)`,
        )
        .bind(recent),
      db()
        .prepare(
          `INSERT INTO notification_outbox (id, profile_id, notification_id, subject, body, status, created_at)
           VALUES ('o-old-sent', ?, NULL, 's', 'b', 'SENT', ?)`,
        )
        .bind(profile.id, old),
      db()
        .prepare(
          `INSERT INTO notification_outbox (id, profile_id, notification_id, subject, body, status, created_at)
           VALUES ('o-old-pending', ?, NULL, 's', 'b', 'PENDING', ?)`,
        )
        .bind(profile.id, old),
      db()
        .prepare(
          `INSERT INTO recovery_token (id, profile_id, token_hash, created_at, expires_at)
           VALUES ('r-old', ?, 'hash-old', ?, ?)`,
        )
        .bind(profile.id, old, old),
      db()
        .prepare(
          `INSERT INTO recovery_token (id, profile_id, token_hash, created_at, expires_at)
           VALUES ('r-new', ?, 'hash-new', ?, '2999-01-01T00:00:00.000Z')`,
        )
        .bind(profile.id, recent),
      db()
        .prepare(
          `INSERT INTO sanctions_screen (address, decision, matched_source, created_at)
           VALUES ('a', 'ALLOW', NULL, ?)`,
        )
        .bind(old),
      db()
        .prepare(
          `INSERT INTO sanctions_screen (address, decision, matched_source, created_at)
           VALUES ('a', 'ALLOW', NULL, ?)`,
        )
        .bind(recent),
      db()
        .prepare(
          `INSERT INTO handle_reclaim
             (id, handle, profile_id, new_handle, reason, report_id, note, actor, created_at)
           VALUES ('h-old', 'x', NULL, 'x-r1', 'DORMANT', NULL, NULL, 'a', ?)`,
        )
        .bind(old),
      db()
        .prepare(
          `INSERT INTO handle_reclaim
             (id, handle, profile_id, new_handle, reason, report_id, note, actor, created_at)
           VALUES ('h-new', 'y', NULL, 'y-r1', 'DORMANT', NULL, NULL, 'a', ?)`,
        )
        .bind(recent),
    ])

    const body = await expectStatus<{ swept: Record<string, number> }>(
      await handleRunRetention(db()),
      200,
    )
    expect(body.swept).toEqual({
      analytics: 1,
      adminAudit: 1,
      notificationOutbox: 1,
      recoveryToken: 1,
      sanctionsScreen: 1,
      handleReclaim: 1,
    })

    expect(await count('SELECT COUNT(*) AS n FROM profile_analytics')).toBe(1)
    expect(await count('SELECT COUNT(*) AS n FROM admin_audit')).toBe(1)
    // The old PENDING row survives; only the old SENT one went.
    expect(
      (
        await db().prepare('SELECT id FROM notification_outbox ORDER BY id').all<{ id: string }>()
      ).results.map((row) => row.id),
    ).toEqual(['o-old-pending'])
    expect(await count('SELECT COUNT(*) AS n FROM recovery_token')).toBe(1)
    expect(await count('SELECT COUNT(*) AS n FROM sanctions_screen')).toBe(1)
    expect(await count('SELECT COUNT(*) AS n FROM handle_reclaim')).toBe(1)

    // Idempotent: nothing left to delete.
    const second = await runRetentionSweep(db())
    expect(Object.values(second).every((value) => value === 0)).toBe(true)
  })
})

describe('0023 schema', () => {
  it('accepts the two new notification kinds and keeps the outbox FK', async () => {
    const profile = await seed('notified')

    const reclaimed = await insertNotification(db(), {
      profileId: profile.id,
      kind: 'HANDLE_RECLAIMED',
      title: 'moved',
      body: null,
      href: null,
    })
    await insertNotification(db(), {
      profileId: profile.id,
      kind: 'IMPERSONATION_REVIEW',
      title: 'reviewed',
      body: null,
      href: null,
    })

    await db()
      .prepare(
        `INSERT INTO notification_outbox (id, profile_id, notification_id, subject, body, status, created_at)
         VALUES ('out-1', ?, ?, 's', 'b', 'PENDING', ?)`,
      )
      .bind(profile.id, reclaimed.id, new Date().toISOString())
      .run()

    const outbox = await listNotificationOutbox(db(), profile.id)
    expect(outbox[0].notificationId).toBe(reclaimed.id)

    // Deleting the notification nulls the link rather than deleting the mail.
    await db().prepare('DELETE FROM notification WHERE id = ?').bind(reclaimed.id).run()
    const after = await listNotificationOutbox(db(), profile.id)
    expect(after[0].notificationId).toBeNull()
  })

  it('checks the impersonation outcome and keeps the reclaim ledger when a profile goes', async () => {
    const reporter = await seed('alice')
    const subject = await seed('bob')

    const filed = await insertReport(db(), {
      subjectProfileId: subject.id,
      reporterProfileId: reporter.id,
      reason: 'IMPERSONATION',
      note: null,
      evidence: [],
    })
    if (!filed.ok) throw new Error('could not file')

    await expect(
      db().prepare('UPDATE report SET outcome = ? WHERE id = ?').bind('BAN', filed.report.id).run(),
    ).rejects.toThrow(/CHECK/i)

    await db()
      .prepare(
        `INSERT INTO handle_reclaim
           (id, handle, profile_id, new_handle, reason, report_id, note, actor, created_at)
         VALUES ('h1', 'bob', ?, 'bob-r1', 'IMPERSONATION', ?, NULL, 'a', ?)`,
      )
      .bind(subject.id, filed.report.id, new Date().toISOString())
      .run()

    // Deleting the profile must not erase the record that the handle moved.
    await db().prepare('DELETE FROM profile WHERE id = ?').bind(subject.id).run()
    const kept = await db()
      .prepare('SELECT profile_id FROM handle_reclaim WHERE id = ?')
      .bind('h1')
      .first<{ profile_id: string | null }>()
    expect(kept?.profile_id).toBeNull()
  })

  it('enforces one sanctions entry per address', async () => {
    const insert = () =>
      db()
        .prepare(
          `INSERT INTO sanctions_list (address, source, reason, added_by, added_at)
           VALUES ('addr', 'MANUAL', NULL, 'a', '2026-01-01')`,
        )
        .run()
    await insert()
    await expect(insert()).rejects.toThrow(/UNIQUE|PRIMARY/i)
  })
})
