/**
 * F-106 and F-114 against real D1: featured placement is curation that can be
 * turned off and never leaks into anything else, and the waitlist stores one
 * contact, de-duplicates it, and is rate-limited per client.
 */

import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { insertProfile } from '../../src/lib/db/profile'
import {
  handleAdminListFeatured,
  handleAdminListWaitlist,
  handleAdminRemoveFeatured,
  handleAdminUpdateFeatured,
  handleAdminUpsertFeatured,
  handleCreateWaitlist,
  handleListFeatured,
} from '../../src/lib/growth/handlers'
import { memoryKv } from '../helpers/kv'
import { expectStatus, post, truncate, type ApiErrorBody } from '../helpers/api'

const db = () => env.DB

const seed = async (handle: string) => {
  const result = await insertProfile(
    db(),
    { handle, kind: 'USER', displayName: handle.toUpperCase(), joinedOn: '2026-01-01' },
    null,
  )
  if (!result.ok) throw new Error(`could not seed ${handle}`)
  return result.profile
}

beforeEach(async () => {
  await db().prepare('DELETE FROM waitlist').run()
  await truncate(db())
})

describe('F-106 featured placement', () => {
  type Featured = { profileId: string; handle: string; sponsored: boolean; active: boolean }

  it('curates a profile, labels it, and hides it when deactivated', async () => {
    await seed('niraj')

    const created = await expectStatus<Featured>(
      await handleAdminUpsertFeatured(db(), post({ handle: 'NIRAJ', sponsored: true, blurb: 'hi' })),
      201,
    )
    expect(created).toMatchObject({ handle: 'niraj', sponsored: true, active: true })

    const publicList = await expectStatus<{ featured: Featured[] }>(await handleListFeatured(db()), 200)
    expect(publicList.featured).toHaveLength(1)
    expect(publicList.featured[0].sponsored).toBe(true)

    const hidden = await expectStatus<Featured>(
      await handleAdminUpdateFeatured(db(), created.profileId, post({ active: false })),
      200,
    )
    expect(hidden.active).toBe(false)

    const after = await expectStatus<{ featured: Featured[] }>(await handleListFeatured(db()), 200)
    expect(after.featured).toEqual([])

    // The admin list still shows it -- hidden is not deleted.
    const admin = await expectStatus<{ featured: Featured[] }>(
      await handleAdminListFeatured(db()),
      200,
    )
    expect(admin.featured).toHaveLength(1)

    expect((await handleAdminRemoveFeatured(db(), created.profileId)).status).toBe(204)
    expect((await handleAdminRemoveFeatured(db(), created.profileId)).status).toBe(404)
  })

  it('refuses an unknown handle and an over-long blurb by field', async () => {
    const missing = await handleAdminUpsertFeatured(db(), post({ handle: 'ghost' }))
    expect((await expectStatus<ApiErrorBody>(missing, 422)).error.fields).toEqual([
      { field: 'handle', reason: 'NOT_FOUND' },
    ])

    await seed('niraj')
    const long = await handleAdminUpsertFeatured(
      db(),
      post({ handle: 'niraj', blurb: 'x'.repeat(141) }),
    )
    expect((await expectStatus<ApiErrorBody>(long, 422)).error.fields).toEqual([
      { field: 'blurb', reason: 'TOO_LONG' },
    ])
  })

  it('cascades with the profile it places', async () => {
    const profile = await seed('niraj')
    await expectStatus(await handleAdminUpsertFeatured(db(), post({ handle: 'niraj' })), 201)

    await db().prepare('DELETE FROM profile WHERE id = ?').bind(profile.id).run()

    const row = await db()
      .prepare('SELECT COUNT(*) AS n FROM featured_profile')
      .first<{ n: number }>()
    expect(row?.n).toBe(0)
  })
})

describe('F-114 waitlist', () => {
  const send = (body: unknown, kv = memoryKv(), ip = '203.0.113.9') =>
    handleCreateWaitlist(db(), post(body, { 'CF-Connecting-IP': ip }), kv)

  it('stores an email once and answers the same for a duplicate', async () => {
    const first = await send({ contact: 'Foo@Example.com' })
    expect(first.status).toBe(202)
    expect(await first.json()).toEqual({ status: 'queued' })

    const second = await send({ contact: 'foo@example.com' })
    expect(second.status).toBe(202)
    expect(await second.json()).toEqual({ status: 'queued' })

    const rows = await db()
      .prepare('SELECT email FROM waitlist')
      .all<{ email: string }>()
    expect(rows.results).toEqual([{ email: 'foo@example.com' }])
  })

  it('stores a wallet as its own kind', async () => {
    const wallet = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
    await expectStatus(await send({ contact: wallet }), 202)

    const row = await db()
      .prepare('SELECT email, wallet FROM waitlist')
      .first<{ email: string | null; wallet: string | null }>()
    expect(row).toEqual({ email: null, wallet })
  })

  it('rejects a bad contact before it reaches D1', async () => {
    const response = await send({ contact: 'not an address' })
    const body = await expectStatus<ApiErrorBody>(response, 422)
    expect(body.error.fields).toEqual([{ field: 'contact', reason: 'INVALID' }])

    const count = await db().prepare('SELECT COUNT(*) AS n FROM waitlist').first<{ n: number }>()
    expect(count?.n).toBe(0)
  })

  it('rate-limits one client, then lists what got through for an admin', async () => {
    const kv = memoryKv()
    for (let index = 0; index < 5; index += 1) {
      await expectStatus(await send({ contact: `person${index}@example.com` }, kv), 202)
    }

    const refused = await send({ contact: 'one-more@example.com' }, kv)
    expect(refused.status).toBe(429)
    expect(await refused.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } })

    const list = await expectStatus<{ entries: { email: string }[]; total: number }>(
      await handleAdminListWaitlist(db(), new URL('https://giftro.fun/api/admin/waitlist')),
      200,
    )
    expect(list.total).toBe(5)
    expect(list.entries).toHaveLength(5)
  })
})
