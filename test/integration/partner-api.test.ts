/**
 * F-112 end to end against real D1: an anonymous application is stored as
 * typed, bad fields are refused by name, and the admin read returns it newest
 * first. No identity is attached to the row.
 */

import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  handleCreatePartnerRequest,
  handleListPartnerRequests,
} from '../../src/lib/api/partner'
import { expectStatus, post, type ApiErrorBody } from '../helpers/api'

const db = () => env.DB

const valid = {
  name: 'Superteam TH',
  contact: 'hello@example.com',
  link: 'https://example.com',
  about: 'We run meetups and would issue attendance badges.',
}

const send = (body: unknown) => handleCreatePartnerRequest(db(), post(body))

beforeEach(async () => {
  await db().prepare('DELETE FROM partner_request').run()
})

describe('POST /api/partner-request', () => {
  it('stores the application and answers with an id', async () => {
    const { id } = await expectStatus<{ id: string }>(await send(valid), 201)

    const row = await db()
      .prepare('SELECT * FROM partner_request WHERE id = ?')
      .bind(id)
      .first<Record<string, unknown>>()
    expect(row).toMatchObject({ ...valid, status: 'PENDING' })
    expect(row!.created_at).toEqual(expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/))
  })

  it('stores no identity: the columns are the ones the form asked for', async () => {
    const { id } = await expectStatus<{ id: string }>(await send(valid), 201)
    const row = await db()
      .prepare('SELECT * FROM partner_request WHERE id = ?')
      .bind(id)
      .first<Record<string, unknown>>()

    expect(Object.keys(row ?? {}).sort()).toEqual([
      'about',
      'contact',
      'created_at',
      'id',
      'link',
      'name',
      'status',
    ])
  })

  it('refuses a bad link and a missing field with the field named', async () => {
    const badLink = await expectStatus<ApiErrorBody>(
      await send({ ...valid, link: 'javascript:alert(1)' }),
      422,
    )
    expect(badLink.error.fields).toEqual(
      expect.arrayContaining([{ field: 'link', reason: 'UNSUPPORTED_SCHEME' }]),
    )

    const missing = await expectStatus<ApiErrorBody>(await send({ name: 'x' }), 422)
    expect(missing.error.fields?.map((field) => field.field)).toEqual(
      expect.arrayContaining(['contact', 'about']),
    )
  })
})

describe('GET /api/admin/partner-requests', () => {
  it('lists newest first with a total', async () => {
    await expectStatus(await send({ ...valid, name: 'first' }), 201)
    await expectStatus(await send({ ...valid, name: 'second' }), 201)

    const page = await expectStatus<{
      requests: { name: string }[]
      total: number
    }>(
      await handleListPartnerRequests(
        db(),
        new URL('https://giftro.fun/api/admin/partner-requests'),
      ),
      200,
    )

    expect(page.total).toBe(2)
    expect(page.requests.map((row) => row.name)).toEqual(['second', 'first'])
  })

  it('bounds the limit instead of trusting the query', async () => {
    await expectStatus(await send(valid), 201)
    const page = await expectStatus<{ requests: unknown[] }>(
      await handleListPartnerRequests(
        db(),
        new URL('https://giftro.fun/api/admin/partner-requests?limit=9999'),
      ),
      200,
    )

    expect(page.requests).toHaveLength(1)
  })
})
