/**
 * The contact email end to end against real D1: it is stored in its own table,
 * only the owner can write it, and no public read can see it.
 */

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  handleCreateProfile,
  handleDeleteProfile,
  handleGetProfile,
} from '../../src/lib/api/profile'
import type { Profile } from '../../src/lib/db/profile'
import {
  clearAccountEmail,
  findAccountEmail,
  findAccountEmailRecord,
  handleUpdateEmail,
  markAccountEmailVerified,
  setAccountEmail,
} from '../../src/lib/onboarding/account'
import { expectStatus, patch, post, truncate, type ApiErrorBody } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const OTHER_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'

const NIRAJ = {
  handle: 'niraj',
  kind: 'USER',
  displayName: 'NIRAJ KAMDAR',
  joinedOn: '2021-03-01',
}

let session: Awaited<ReturnType<typeof createSessionFixture>>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const createProfile = async (wallet = WALLET) =>
  expectStatus<Profile>(
    await handleCreateProfile(db(), post(NIRAJ, await headersFor(wallet)), session.config),
    201,
  )

const updateEmail = async (body: unknown, wallet = WALLET) =>
  handleUpdateEmail(db(), patch(body, await headersFor(wallet)), session.config)

beforeEach(async () => {
  // Cascades with the profile, but say it first so a failed cascade cannot
  // silently leave a row behind for the next test.
  await db().prepare('DELETE FROM account_email').run()
  await truncate(db())
})

describe('PATCH /api/account/email', () => {
  it('stores a normalised address for the owner', async () => {
    await createProfile()

    const response = await updateEmail({ email: '  GM@You.DEV ' })
    expect(await expectStatus(response, 200)).toEqual({ email: 'gm@you.dev' })

    const stored = await db()
      .prepare('SELECT email FROM account_email')
      .first<{ email: string }>()
    expect(stored?.email).toBe('gm@you.dev')
  })

  it('replaces an existing address rather than adding a second row', async () => {
    await createProfile()

    await updateEmail({ email: 'one@you.dev' })
    await updateEmail({ email: 'two@you.dev' })

    const rows = await db().prepare('SELECT email FROM account_email').all<{ email: string }>()
    expect(rows.results).toEqual([{ email: 'two@you.dev' }])
  })

  it('clears with null or an empty string', async () => {
    await createProfile()
    await updateEmail({ email: 'gm@you.dev' })

    expect(await expectStatus(await updateEmail({ email: null }), 200)).toEqual({ email: null })
    expect(
      await db().prepare('SELECT COUNT(*) AS n FROM account_email').first<{ n: number }>(),
    ).toEqual({ n: 0 })

    await updateEmail({ email: 'gm@you.dev' })
    await updateEmail({ email: '' })
    expect(
      await db().prepare('SELECT COUNT(*) AS n FROM account_email').first<{ n: number }>(),
    ).toEqual({ n: 0 })
  })

  it('needs a session', async () => {
    await createProfile()
    const response = await handleUpdateEmail(db(), patch({ email: 'gm@you.dev' }), session.config)
    const body = await expectStatus<ApiErrorBody>(response, 401)
    expect(body.error.code).toBe('UNAUTHORIZED')
  })

  it('refuses a wallet that owns no giftro', async () => {
    await createProfile()
    const response = await updateEmail({ email: 'gm@you.dev' }, OTHER_WALLET)
    expect(response.status).toBe(404)
  })

  it('rejects a malformed address with the field named', async () => {
    await createProfile()
    const body = await expectStatus<ApiErrorBody>(await updateEmail({ email: 'not-an-email' }), 422)
    expect(body.error.fields).toEqual([{ field: 'email', reason: 'INVALID' }])
  })

  it('rejects a non-string address', async () => {
    await createProfile()
    const body = await expectStatus<ApiErrorBody>(await updateEmail({ email: 42 }), 422)
    expect(body.error.fields).toEqual([{ field: 'email', reason: 'EXPECTED_STRING' }])
  })
})

describe('privacy', () => {
  it('never appears in the public profile response', async () => {
    await createProfile()
    await updateEmail({ email: 'gm@you.dev' })

    const response = await handleGetProfile(db(), 'niraj')
    const text = await response.text()

    expect(text).not.toContain('gm@you.dev')
    expect(JSON.parse(text)).not.toHaveProperty('email')
  })

  it('is removed with the profile it belongs to', async () => {
    await createProfile()
    await updateEmail({ email: 'gm@you.dev' })

    const request = new Request('https://giftro.fun/api', {
      method: 'DELETE',
      headers: { ...(await headersFor(WALLET)), 'content-type': 'application/json' },
      body: JSON.stringify({ confirmHandle: 'niraj' }),
    })
    await expectStatus(await handleDeleteProfile(db(), 'niraj', request, session.config), 204)

    expect(
      await db().prepare('SELECT COUNT(*) AS n FROM account_email').first<{ n: number }>(),
    ).toEqual({ n: 0 })
  })
})

describe('storage helpers', () => {
  it('round-trips and clears by profile id', async () => {
    const profile = await createProfile()

    expect(await findAccountEmail(db(), profile.id)).toBeNull()
    await setAccountEmail(db(), profile.id, 'gm@you.dev')
    expect(await findAccountEmail(db(), profile.id)).toBe('gm@you.dev')
    await clearAccountEmail(db(), profile.id)
    expect(await findAccountEmail(db(), profile.id)).toBeNull()
  })

  it('keeps the proof for the same address and drops it for a different one', async () => {
    const profile = await createProfile()

    await setAccountEmail(db(), profile.id, 'gm@you.dev')
    await markAccountEmailVerified(db(), profile.id, 'gm@you.dev')

    // Re-saving the same address is not a change.
    await setAccountEmail(db(), profile.id, 'gm@you.dev')
    expect((await findAccountEmailRecord(db(), profile.id))?.verifiedAt).not.toBeNull()

    // A new address has not been proven, whatever the old one had.
    await setAccountEmail(db(), profile.id, 'other@you.dev')
    expect((await findAccountEmailRecord(db(), profile.id))?.verifiedAt).toBeNull()
  })

  it('will not mark an address verified that is not the one on file', async () => {
    const profile = await createProfile()
    await setAccountEmail(db(), profile.id, 'gm@you.dev')

    expect(await markAccountEmailVerified(db(), profile.id, 'other@you.dev')).toBe(false)
    expect((await findAccountEmailRecord(db(), profile.id))?.verifiedAt).toBeNull()
  })
})
