/**
 * F-144 end to end against real D1: a public note is stored with its page and
 * nothing else, bad notes are refused by field, and one client cannot flood
 * the table.
 */

import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { handleCreateFeedback } from '../../src/lib/api/feedback'
import { findFeedbackById } from '../../src/lib/db/feedback'
import { memoryKv } from '../helpers/kv'
import { expectStatus, post, truncate, type ApiErrorBody } from '../helpers/api'

const db = () => env.DB
const IP = '203.0.113.9'

const send = (body: unknown, kv = memoryKv(), ip = IP) =>
  handleCreateFeedback(db(), post(body, { 'CF-Connecting-IP': ip }), kv)

beforeEach(async () => {
  await db().prepare('DELETE FROM feedback').run()
  await truncate(db())
})

describe('POST /api/feedback', () => {
  it('stores the message and page and answers with an id', async () => {
    const { id } = await expectStatus<{ id: string }>(
      await send({ message: '  the mint tab is blank  ', page: '/niraj/edit' }),
      201,
    )

    const row = await findFeedbackById(db(), id)
    expect(row).toMatchObject({
      message: 'the mint tab is blank',
      page: '/niraj/edit',
      profile_id: null,
    })
    expect(row?.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })

  it('stores nothing it was not given: no IP, wallet or email column', async () => {
    const { id } = await expectStatus<{ id: string }>(
      await send({ message: 'hello', page: '/' }),
      201,
    )
    const row = await findFeedbackById(db(), id)
    expect(Object.keys(row ?? {}).sort()).toEqual([
      'created_at',
      'id',
      'message',
      'page',
      'profile_id',
    ])
    expect(JSON.stringify(row)).not.toContain(IP)
  })

  it('rejects an empty message with the field named', async () => {
    const body = await expectStatus<ApiErrorBody>(
      await send({ message: '   ', page: '/app' }),
      422,
    )
    expect(body.error.code).toBe('VALIDATION_FAILED')
    expect(body.error.fields).toEqual(
      expect.arrayContaining([{ field: 'message', reason: 'EMPTY' }]),
    )
  })

  it('rejects an over-long message before it reaches the schema', async () => {
    const body = await expectStatus<ApiErrorBody>(
      await send({ message: 'x'.repeat(2001), page: '/app' }),
      422,
    )
    expect(body.error.fields).toEqual(
      expect.arrayContaining([{ field: 'message', reason: 'TOO_LONG' }]),
    )
  })

  it('rate-limits one client after the policy limit, and not another', async () => {
    const kv = memoryKv()
    for (let index = 0; index < 5; index += 1) {
      await expectStatus(await send({ message: `note ${index}`, page: '/app' }, kv), 201)
    }

    const refused = await send({ message: 'one more', page: '/app' }, kv)
    expect(refused.status).toBe(429)
    expect(refused.headers.get('retry-after')).toBeTruthy()
    expect(await refused.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } })

    // A different client has its own budget.
    await expectStatus(
      await send({ message: 'from elsewhere', page: '/app' }, kv, '198.51.100.9'),
      201,
    )
  })
})
