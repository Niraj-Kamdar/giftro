/**
 * One error shape across the API: `{ error: { code, message, fields? } }`.
 *
 * The shape is the contract the browser client parses (`lib/api/client.ts`
 * turns `fields` into per-input messages), so it is worth pinning at every
 * handler that can produce an error rather than trusting each one to remember.
 * `fields` is asserted to appear only on validation failures, and messages are
 * checked for the internal details X-081 says must never be echoed.
 */

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { handleCreateProfile, handleGetProfile, handleListProfiles, handlePatchProfile } from '../../src/lib/api/profile'
import { handleCreateQuest, handleListQuests } from '../../src/lib/api/quest'
import { handleCreateOrgRequest, handleDecideOrgRequest } from '../../src/lib/api/orgRequest'
import { handleGetMintQuote, handlePostMint } from '../../src/lib/api/mint'
import { handleVerify } from '../../src/lib/api/session'
import { enforceRateLimit } from '../../src/lib/security/rateLimit'
import { post, truncate } from '../helpers/api'
import { memoryKv } from '../helpers/kv'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const OTHER_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'

let session: Awaited<ReturnType<typeof createSessionFixture>>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const validProfile = {
  handle: 'niraj',
  kind: 'USER',
  displayName: 'NIRAJ KAMDAR',
  joinedOn: '2021-03-01',
}

const seedProfile = async () => {
  const response = await handleCreateProfile(
    db(),
    post(validProfile, await headersFor(WALLET)),
    session.config,
  )
  expect(response.status).toBe(201)
}

/**
 * Asserts the envelope and returns the error object for a closer look.
 * `fields` is the only optional member, so a stray key is a contract change.
 */
async function expectEnvelope(response: Response, status: number, code: string) {
  expect(response.status).toBe(status)
  expect(response.headers.get('content-type')).toContain('application/json')

  const body = (await response.json()) as Record<string, unknown>
  expect(Object.keys(body)).toEqual(['error'])

  const error = body.error as Record<string, unknown>
  expect(error.code).toBe(code)
  expect(typeof error.message).toBe('string')
  expect((error.message as string).length).toBeGreaterThan(0)
  // No stack traces, SQL, or stringified internals in a message meant for a person.
  expect(error.message as string).not.toMatch(/SQLITE|D1_ERROR|Error:|at \w+\.\w+/)

  for (const key of Object.keys(error)) expect(['code', 'message', 'fields']).toContain(key)
  if ('fields' in error) {
    expect(Array.isArray(error.fields)).toBe(true)
    for (const field of error.fields as Record<string, unknown>[]) {
      expect(Object.keys(field).sort()).toEqual(['field', 'reason'])
    }
  }

  return error
}

beforeEach(() => truncate(db()))

describe('the API error envelope', () => {
  it('covers auth failures: 401 with no identity', async () => {
    await expectEnvelope(await handleCreateProfile(db(), post(validProfile), session.config), 401, 'UNAUTHORIZED')

    await expectEnvelope(
      await handleVerify(db(), post({ message: 'x', signature: 'y' }), { secret: '' }),
      401,
      'UNAUTHORIZED',
    )
  })

  it('covers ownership failures: 403 for a signed-in non-owner', async () => {
    await seedProfile()
    await expectEnvelope(
      await handlePatchProfile(
        db(),
        'niraj',
        post({ bio: 'mine now' }, await headersFor(OTHER_WALLET)),
        session.config,
      ),
      403,
      'FORBIDDEN',
    )
  })

  it('covers missing resources: 404 for a profile and its quests', async () => {
    await expectEnvelope(await handleGetProfile(db(), 'nobody'), 404, 'NOT_FOUND')
    await expectEnvelope(await handleListQuests(db(), 'nobody'), 404, 'NOT_FOUND')
    // `/api/og` uses the same `notFound` helper, but its module imports
    // workers-og's WASM, which the Vitest pool cannot load. Covered by the
    // shared helper rather than by a duplicate test that cannot run.
  })

  it('covers malformed JSON: 400, distinct from a rejected field', async () => {
    const error = await expectEnvelope(
      await handleCreateProfile(db(), post('{ not json', await headersFor(WALLET)), session.config),
      400,
      'INVALID_JSON',
    )
    expect(error).not.toHaveProperty('fields')
  })

  it('covers validation failures: 422 and fields, never anything else', async () => {
    const created = await expectEnvelope(
      await handleCreateProfile(
        db(),
        post({ ...validProfile, handle: 'x', displayName: '' }, await headersFor(WALLET)),
        session.config,
      ),
      422,
      'VALIDATION_FAILED',
    )
    expect(Array.isArray(created.fields)).toBe(true)

    await seedProfile()
    await expectEnvelope(
      await handleCreateQuest(
        db(),
        'niraj',
        post({ type: 'PROJECT', status: 'SHIPPED' }, await headersFor(WALLET)),
        session.config,
      ),
      422,
      'VALIDATION_FAILED',
    )

    await expectEnvelope(
      await handleCreateOrgRequest(
        db(),
        post({ ...validProfile, kind: 'ORG', contact: '' }, await headersFor(WALLET)),
        session.config,
      ),
      422,
      'VALIDATION_FAILED',
    )

    await expectEnvelope(
      await handleListProfiles(db(), new URL('https://giftro.fun/api/profile?kind=NOPE')),
      422,
      'VALIDATION_FAILED',
    )
  })

  it('covers conflicts and unconfigured services without inventing codes', async () => {
    await seedProfile()
    await expectEnvelope(
      await handleCreateProfile(db(), post(validProfile, await headersFor(WALLET)), session.config),
      409,
      'ALREADY_HAS_PROFILE',
    )

    await expectEnvelope(await handleGetMintQuote(null), 503, 'MINT_UNAVAILABLE')
    await expectEnvelope(
      await handlePostMint(db(), 'niraj', post({}), session.config, null),
      503,
      'MINT_UNAVAILABLE',
    )

    await expectEnvelope(
      await handleDecideOrgRequest(db(), 'missing', post({ decision: 'REJECT' })),
      404,
      'NOT_FOUND',
    )
    await expectEnvelope(
      await handleDecideOrgRequest(db(), 'missing', post({ decision: 'MAYBE' })),
      422,
      'VALIDATION_FAILED',
    )
  })

  it('covers rate limiting: 429 with the envelope and Retry-After', async () => {
    const kv = memoryKv()
    const request = new Request('https://giftro.fun/api/auth/nonce', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '203.0.113.9' },
    })
    const now = 1_800_000_000_000

    let response: Response | null = null
    for (let index = 0; index <= 20; index += 1) {
      response = await enforceRateLimit(kv, request, 'auth:nonce', now)
    }

    expect(response!.headers.get('retry-after')).toBe('60')
    await expectEnvelope(response!, 429, 'RATE_LIMITED')
  })
})
