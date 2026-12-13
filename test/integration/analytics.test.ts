/**
 * F-016 acceptance: privacy is the criterion, so the tests are about what is
 * NOT in the database as much as what is.
 *
 * The headline case is `does not persist the IP or user agent`: distinctive
 * values go in, every column comes back out, and neither value may appear
 * anywhere in the dump. The second is `counts one visitor once per day`, which
 * pins the dedupe the UNIQUE key exists for.
 */

import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  handleGetProfileAnalytics,
  handleRecordAnalyticsEvent,
} from '../../src/lib/analytics/handler'
import type { AnalyticsSummary } from '../../src/lib/analytics/db'
import { authHeaders, createSessionFixture } from '../helpers/session'
import { truncate } from '../helpers/api'

const db = () => env.DB

const OWNER = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const OTHER = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'
const SESSION = createSessionFixture()

const IP = '203.0.113.99'
const UA = 'PrivacyTestAgent/1.7 (uniquely-identifiable)'

const DAY_ONE = new Date('2026-12-13T10:00:00.000Z')
const DAY_TWO = new Date('2026-12-14T10:00:00.000Z')

const VIEW = { handle: 'niraj', kind: 'VIEW' }

async function seedProfile(ownerId: string | null = OWNER): Promise<void> {
  await db()
    .prepare(
      `INSERT INTO profile (id, handle, kind, display_name, joined_on, owner_id, created_at, updated_at)
       VALUES ('p1', 'niraj', 'USER', 'NIRAJ', '2021-03-01', ?, 'x', 'x')`,
    )
    .bind(ownerId)
    .run()
}

function eventRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request('https://giftro.fun/api/analytics/event', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'cf-connecting-ip': IP,
      'user-agent': UA,
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

const record = (
  body: unknown,
  { now = DAY_ONE, headers = {}, salt = 'test-salt' as string | null } = {},
) => {
  const secrets = salt === null ? {} : { ANALYTICS_SALT: salt }
  return handleRecordAnalyticsEvent(db(), eventRequest(body, headers), secrets, { now })
}

const rowCount = async (): Promise<number> =>
  (await db().prepare('SELECT COUNT(*) AS n FROM profile_analytics').first<{ n: number }>())?.n ?? 0

beforeEach(async () => {
  // profile_analytics cascades from profile, but truncate() is shared with the
  // other suites and does not know this table exists -- delete it first so a
  // failed cascade can never leak rows into the next test.
  await db().prepare('DELETE FROM profile_analytics').run()
  await truncate(db())
  await seedProfile()
})

describe('recording events', () => {
  it('counts one visitor once per day', async () => {
    await record(VIEW)
    await record(VIEW)
    await record(VIEW)
    expect(await rowCount()).toBe(1)

    // The next day is a new bucket, so the same visitor counts again.
    await record(VIEW, { now: DAY_TWO })
    expect(await rowCount()).toBe(2)
  })

  it('counts a different address or a different agent as another visitor', async () => {
    await record(VIEW)
    await record(VIEW, { headers: { 'cf-connecting-ip': '198.51.100.7' } })
    await record(VIEW, { headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux) Chrome/120' } })

    expect(await rowCount()).toBe(3)
  })

  it('drops obvious bots and requests with no user agent', async () => {
    await record(VIEW, { headers: { 'user-agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' } })
    await record(VIEW, { headers: { 'user-agent': 'Discordbot/2.0' } })
    await record(VIEW, { headers: { 'user-agent': '' } })

    expect(await rowCount()).toBe(0)
  })

  it('does not persist the IP or user agent anywhere', async () => {
    await record({
      handle: 'niraj',
      kind: 'VIEW',
      source: 'https://x.com/someone/status/1?token=super-secret',
    })

    const { results } = await db().prepare('SELECT * FROM profile_analytics').all()
    const dump = JSON.stringify(results)

    expect(dump).not.toContain(IP)
    expect(dump).not.toContain('PrivacyTestAgent')
    expect(dump).not.toContain('super-secret')

    const row = results[0] as { visitor_hash: string; referrer_host: string }
    expect(row.visitor_hash).toMatch(/^[0-9a-f]{64}$/)
    // Only the host survives from the referrer URL.
    expect(row.referrer_host).toBe('x.com')
  })

  it('has no column that could hold an address or an agent', async () => {
    const { results } = await db()
      .prepare("SELECT name FROM pragma_table_info('profile_analytics')")
      .all<{ name: string }>()

    expect(results.map((row) => row.name).sort()).toEqual([
      'created_at',
      'day',
      'id',
      'kind',
      'profile_id',
      'referrer_host',
      'target_host',
      'visitor_hash',
    ])
  })

  it('stores one click per visitor per day per destination', async () => {
    const click = (source: string) => ({ handle: 'niraj', kind: 'LINK_CLICK', source })

    await record(click('https://github.com/a'))
    await record(click('https://github.com/a'))
    expect(await rowCount()).toBe(1)

    await record(click('https://x.com/b'))
    expect(await rowCount()).toBe(2)

    const { results } = await db()
      .prepare("SELECT target_host FROM profile_analytics ORDER BY target_host")
      .all<{ target_host: string }>()
    expect(results.map((row) => row.target_host)).toEqual(['github.com', 'x.com'])
  })

  it('answers the same for an unknown handle as for a recorded event', async () => {
    const response = await record({ handle: 'nobody', kind: 'VIEW' })
    expect(response.status).toBe(204)
    expect(await rowCount()).toBe(0)
  })

  it('rejects an unknown event kind', async () => {
    const response = await record({ handle: 'niraj', kind: 'PURCHASE' })
    expect(response.status).toBe(422)
    expect(await rowCount()).toBe(0)
  })

  it('records nothing in production without a salt', async () => {
    await record(VIEW, { salt: null })
    expect(await rowCount()).toBe(0)
  })

  it('cascades with the profile it belongs to', async () => {
    await record(VIEW)
    expect(await rowCount()).toBe(1)

    await db().prepare("DELETE FROM profile WHERE id = 'p1'").run()
    expect(await rowCount()).toBe(0)
  })
})

describe('the owner summary', () => {
  const summary = async (wallet: string | null): Promise<Response> => {
    const headers = wallet ? authHeaders(await SESSION.walletToken(wallet)) : {}
    const request = new Request('https://giftro.fun/api/profile/niraj/analytics', { headers })
    return handleGetProfileAnalytics(db(), 'niraj', request, SESSION.config)
  }

  it('is refused without a session and to a different wallet', async () => {
    expect((await summary(null)).status).toBe(401)
    expect((await summary(OTHER)).status).toBe(403)
  })

  it('404s an unknown handle', async () => {
    const request = new Request('https://giftro.fun/api/profile/nobody/analytics')
    const response = await handleGetProfileAnalytics(db(), 'nobody', request, SESSION.config)
    expect(response.status).toBe(404)
  })

  it('is refused for an ownerless profile rather than claiming it on a read', async () => {
    await db().prepare('UPDATE profile SET owner_id = NULL').run()
    expect((await summary(OWNER)).status).toBe(403)

    const owner = await db().prepare('SELECT owner_id FROM profile').first<{ owner_id: string | null }>()
    expect(owner?.owner_id).toBeNull()
  })

  it('returns aggregates to the owner and no visitor hashes', async () => {
    await record({ ...VIEW, source: 'https://x.com/post/1' })
    await record(VIEW, { headers: { 'cf-connecting-ip': '198.51.100.7' } })
    await record({ handle: 'niraj', kind: 'LINK_CLICK', source: 'https://github.com/a' })

    const response = await summary(OWNER)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('no-store')

    const payload = (await response.json()) as AnalyticsSummary
    expect(payload.totals).toEqual({ views: 2, visitors: 2, clicks: 1 })
    expect(payload.viewsByDay).toEqual([{ day: '2026-12-13', views: 2 }])
    expect(payload.referrers).toEqual([{ host: 'x.com', views: 1 }])
    expect(payload.links).toEqual([{ host: 'github.com', clicks: 1 }])

    const hash = await db()
      .prepare('SELECT visitor_hash FROM profile_analytics LIMIT 1')
      .first<{ visitor_hash: string }>()
    expect(JSON.stringify(payload)).not.toContain(hash!.visitor_hash)
  })
})
