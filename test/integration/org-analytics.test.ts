// F-074: the org console's numbers, and who may read them. The analytics read
// is an aggregate over existing rows -- badge statuses, event check-ins and the
// org sheet's own view beacon -- so the fixture writes exactly those and
// nothing else.

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { revokeBadge } from '../../src/lib/db/badge'
import { readOrgAnalytics } from '../../src/lib/db/org'
import { handleGetOrgAnalytics, handleInviteOrgMember } from '../../src/lib/api/badge'
import { post, truncate } from '../helpers/api'
import { addTemplate, issue, seedProfile, T0 } from '../helpers/badge-seed'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const ORG_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'
const MEMBER_WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'
const STRANGER_WALLET = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1'

const NOW = new Date('2026-12-14T12:00:00.000Z')

let session: ReturnType<typeof createSessionFixture>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const seedOrg = async () => {
  const org = await seedProfile('analytics-org', 'ORG', {}, ORG_WALLET)
  const award = await addTemplate(org, 'AWARD', 'A')
  const attendance = await addTemplate(org, 'ATTENDANCE', 'B')
  const person = await seedProfile('person')
  const other = await seedProfile('other')

  await issue(award, { recipientProfileId: person.id })
  await issue(attendance, { recipientWallet: STRANGER_WALLET }, 'PENDING')
  const revoked = await issue(attendance, { recipientProfileId: person.id })
  await revokeBadge(db(), revoked.id, T0)

  await db()
    .prepare(
      `INSERT INTO event (id, org_profile_id, slug, title, starts_at, status, created_at, updated_at)
       VALUES ('e1', ?, 'meetup', 'MEETUP', ?, 'SCHEDULED', ?, ?)`,
    )
    .bind(org.id, T0, T0, T0)
    .run()
  for (const profileId of [person.id, other.id]) {
    await db()
      .prepare(
        `INSERT INTO event_checkin (event_id, profile_id, checked_in_at, code_hash)
         VALUES ('e1', ?, ?, 'hash')`,
      )
      .bind(profileId, T0)
      .run()
  }

  // The only view data that exists: the org sheet's own beacon rows.
  for (const [day, visitor] of [
    ['2026-12-10', 'recent'],
    ['2026-01-01', 'old'],
  ]) {
    await db()
      .prepare(
        `INSERT INTO profile_analytics
           (profile_id, kind, day, visitor_hash, referrer_host, target_host, created_at)
         VALUES (?, 'VIEW', ?, ?, NULL, '', ?)`,
      )
      .bind(org.id, day, visitor, T0)
      .run()
  }

  return { org, award }
}

beforeEach(() => truncate(db()))

describe('org analytics (F-074)', () => {
  it('reports templates, statuses, check-ins and the org sheet views', async () => {
    const { org, award } = await seedOrg()

    const analytics = await readOrgAnalytics(db(), org.id, NOW)

    expect(analytics.templates).toBe(2)
    expect(analytics.badges).toEqual({ issued: 3, claimed: 1, pending: 1, revoked: 1 })
    expect(analytics.attendanceCheckins).toBe(2)
    // The window is the 30 days before NOW: 2026-12-10 counts, 2026-01-01 does not.
    expect(analytics.sheetViews).toEqual({ total: 2, last30Days: 1 })
    expect(analytics.byTemplate.find((template) => template.id === award.id)).toMatchObject({
      issued: 1,
      claimed: 1,
      pending: 0,
    })
    expect(analytics.truncated).toBe(false)
  })

  it('is readable by the owner and by a member, and by nobody else', async () => {
    await seedOrg()

    const owner = await handleGetOrgAnalytics(
      db(),
      'analytics-org',
      post({}, await headersFor(ORG_WALLET)),
      session.config,
    )
    expect(owner.status).toBe(200)

    const invited = await handleInviteOrgMember(
      db(),
      'analytics-org',
      post({ wallet: MEMBER_WALLET, role: 'VIEWER' }, await headersFor(ORG_WALLET)),
      session.config,
    )
    expect(invited.status).toBe(201)

    const member = await handleGetOrgAnalytics(
      db(),
      'analytics-org',
      post({}, await headersFor(MEMBER_WALLET)),
      session.config,
    )
    expect(member.status).toBe(200)

    // A signed-in stranger: authenticated, not a member.
    await seedProfile('stranger', 'USER', {}, STRANGER_WALLET)
    const stranger = await handleGetOrgAnalytics(
      db(),
      'analytics-org',
      post({}, await headersFor(STRANGER_WALLET)),
      session.config,
    )
    expect(stranger.status).toBe(403)

    const anonymous = await handleGetOrgAnalytics(
      db(),
      'analytics-org',
      post({}),
      session.config,
    )
    expect(anonymous.status).toBe(401)
  })
})
