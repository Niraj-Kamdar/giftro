/**
 * F-103 and F-105 end to end against real D1: the attribution edge is written
 * once and not to yourself, and a short link can only ever redirect to a
 * stored, validated target the owner controls.
 */

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { handleCreateProfile } from '../../src/lib/api/profile'
import { insertProfile, type Profile } from '../../src/lib/db/profile'
import {
  attributeReferral,
  ensureReferralCode,
  findReferrerByCode,
  referralSummary,
} from '../../src/lib/growth/referral'
import { clickShortLink } from '../../src/lib/growth/links'
import {
  handleCreateLink,
  handleDeleteLink,
  handleListLinks,
  handleReferralSummary,
  handleUpdateLink,
} from '../../src/lib/growth/handlers'
import { authHeaders, createSessionFixture } from '../helpers/session'
import { del, expectStatus, patch, post, truncate, type ApiErrorBody } from '../helpers/api'

const db = () => env.DB

const WALLET_A = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const WALLET_B = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'
const WALLET_C = '4Nd1mBQtrMJVYVfKf2v8yiYvNGrPxVPRnDqbXQ9LxpXo'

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

const referredBy = (id: string) =>
  db()
    .prepare('SELECT referred_by FROM profile WHERE id = ?')
    .bind(id)
    .first<{ referred_by: string | null }>()

beforeEach(async () => {
  await db().prepare('DELETE FROM waitlist').run()
  await truncate(db())
})

describe('F-103 referral attribution', () => {
  it('allocates one stable code per profile', async () => {
    const alice = await seed('alice', WALLET_A)
    const first = await ensureReferralCode(db(), alice.id)
    const second = await ensureReferralCode(db(), alice.id)

    expect(first).toMatch(/^[a-z0-9]{10}$/)
    expect(second).toBe(first)
    expect((await findReferrerByCode(db(), first!))?.handle).toBe('alice')
  })

  it('writes the edge once and reports the count back to the owner', async () => {
    const alice = await seed('alice', WALLET_A)
    const bob = await seed('bob', WALLET_B)
    const code = await ensureReferralCode(db(), alice.id)

    expect(
      await attributeReferral(db(), { profileId: bob.id, wallet: WALLET_B, rawCode: code }),
    ).toBe(true)

    expect((await referredBy(bob.id))?.referred_by).toBe(alice.id)

    const summary = await referralSummary(db(), alice.id)
    expect(summary).toMatchObject({ code, count: 1, handles: ['bob'] })

    // A second attribution is a no-op, even from another code.
    const carol = await seed('carol', WALLET_C)
    expect(
      await attributeReferral(db(), { profileId: carol.id, wallet: WALLET_C, rawCode: code }),
    ).toBe(true)
    expect((await referralSummary(db(), alice.id)).count).toBe(2)

    // Re-attributing the same profile changes nothing (the edge is immutable).
    expect(
      await attributeReferral(db(), { profileId: bob.id, wallet: WALLET_B, rawCode: code }),
    ).toBe(false)
    expect((await referredBy(bob.id))?.referred_by).toBe(alice.id)
  })

  it('ignores a self-referral, an unknown code and a malformed one', async () => {
    const alice = await seed('alice', WALLET_A)
    const bob = await seed('bob', WALLET_B)
    const code = await ensureReferralCode(db(), alice.id)

    // The wallet that owns the referrer cannot attribute to itself...
    expect(
      await attributeReferral(db(), { profileId: bob.id, wallet: WALLET_A, rawCode: code }),
    ).toBe(false)
    // ...nor can a linked wallet of the referrer.
    await db()
      .prepare(
        `INSERT INTO linked_wallet (profile_id, address, created_at)
         VALUES (?, ?, '2026-01-01')`,
      )
      .bind(alice.id, WALLET_C)
      .run()
    expect(
      await attributeReferral(db(), { profileId: bob.id, wallet: WALLET_C, rawCode: code }),
    ).toBe(false)

    expect(
      await attributeReferral(db(), { profileId: bob.id, wallet: WALLET_C, rawCode: 'nosuchcode' }),
    ).toBe(false)
    expect(
      await attributeReferral(db(), { profileId: bob.id, wallet: WALLET_C, rawCode: 'NO SPACES' }),
    ).toBe(false)
    expect((await referredBy(bob.id))?.referred_by).toBeNull()
  })

  it('refuses to rewrite an edge in SQL', async () => {
    const alice = await seed('alice', WALLET_A)
    const bob = await seed('bob', WALLET_B)
    const carol = await seed('carol', WALLET_C)

    await db()
      .prepare('UPDATE profile SET referred_by = ? WHERE id = ?')
      .bind(alice.id, bob.id)
      .run()

    await expect(
      db()
        .prepare('UPDATE profile SET referred_by = ? WHERE id = ?')
        .bind(carol.id, bob.id)
        .run(),
    ).rejects.toThrow(/REFERRAL_IMMUTABLE/)

    await expect(
      db()
        .prepare('UPDATE profile SET referred_by = id WHERE id = ?')
        .bind(carol.id)
        .run(),
    ).rejects.toThrow(/REFERRAL_SELF/)
  })

  it('captures the cookie during profile creation, and never fails on a bad one', async () => {
    const alice = await seed('alice', WALLET_A)
    const code = await ensureReferralCode(db(), alice.id)
    const token = await session.walletToken(WALLET_B)

    const created = await handleCreateProfile(
      db(),
      post(
        { handle: 'bobby', kind: 'USER', displayName: 'BOBBY', joinedOn: '2026-01-01' },
        { cookie: `giftro-session=${encodeURIComponent(token)}; giftro_ref=${code}` },
      ),
      session.config,
    )
    const bob = await expectStatus<Profile>(created, 201)
    expect((await referredBy(bob.id))?.referred_by).toBe(alice.id)

    const tokenC = await session.walletToken(WALLET_C)
    const withBadCookie = await handleCreateProfile(
      db(),
      post(
        { handle: 'carol', kind: 'USER', displayName: 'CAROL', joinedOn: '2026-01-01' },
        { cookie: `giftro-session=${encodeURIComponent(tokenC)}; giftro_ref=not-a-code` },
      ),
      session.config,
    )
    const carol = await expectStatus<Profile>(withBadCookie, 201)
    expect((await referredBy(carol.id))?.referred_by).toBeNull()
  })

  it('answers the owner summary from the session, never a handle in the path', async () => {
    await seed('alice', WALLET_A)
    await seed('bob', WALLET_B)
    const token = await session.walletToken(WALLET_A)
    const request = new Request('https://giftro.fun/api/referrals', {
      headers: { cookie: `giftro-session=${encodeURIComponent(token)}` },
    })

    const summary = await expectStatus<{ code: string; count: number }>(
      await handleReferralSummary(db(), request, session.config),
      200,
    )
    expect(summary.code).toMatch(/^[a-z0-9]{10}$/)
    expect(summary.count).toBe(0)
  })
})

describe('F-105 short links', () => {
  const createLink = async (wallet: string, body: unknown) =>
    handleCreateLink(db(), post(body, await headersFor(wallet)), session.config)

  it('creates a profile link, counts a visit and redirects to the handle', async () => {
    await seed('alice', WALLET_A)
    await seed('bob', WALLET_B)

    const link = await expectStatus<{ id: string; code: string; target: { handle: string } }>(
      await createLink(WALLET_A, { target: 'alice' }),
      201,
    )
    expect(link.target.handle).toBe('alice')

    expect(await clickShortLink(db(), link.code)).toEqual({ location: '/alice' })
    expect(await clickShortLink(db(), link.code)).toEqual({ location: '/alice' })

    const links = await expectStatus<{ links: { clicks: number }[] }>(
      await handleListLinks(
        db(),
        new Request('https://giftro.fun/api/links', {
          headers: await headersFor(WALLET_A),
        }),
        session.config,
      ),
      200,
    )
    expect(links.links[0].clicks).toBe(2)

    // Unknown code is a miss, not a redirect to anywhere.
    expect(await clickShortLink(db(), 'nosuchcode')).toBeNull()
  })

  it('allows a public https target and refuses private or non-https ones', async () => {
    await seed('alice', WALLET_A)

    const link = await expectStatus<{ code: string }>(
      await createLink(WALLET_A, { target: 'https://example.com/work' }),
      201,
    )
    expect(await clickShortLink(db(), link.code)).toEqual({
      location: 'https://example.com/work',
    })

    for (const target of [
      'http://example.com',
      'https://127.0.0.1/admin',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]/',
      'javascript:alert(1)',
    ]) {
      const refused = await createLink(WALLET_A, { target })
      const body = await expectStatus<ApiErrorBody>(refused, 422)
      expect(body.error.fields).toEqual(
        expect.arrayContaining([{ field: 'target', reason: expect.any(String) }]),
      )
    }
  })

  it('re-validates a stored URL on the way out, so a bad row cannot redirect', async () => {
    await seed('alice', WALLET_A)
    const link = await expectStatus<{ id: string; code: string }>(
      await createLink(WALLET_A, { target: 'https://example.com' }),
      201,
    )

    await db()
      .prepare('UPDATE short_link SET target_url = ? WHERE id = ?')
      .bind('https://192.168.1.1/router', link.id)
      .run()

    expect(await clickShortLink(db(), link.code)).toBeNull()
  })

  it('scopes every write to its owner and 404s somebody else’s row', async () => {
    await seed('alice', WALLET_A)
    await seed('carol', WALLET_C)

    const link = await expectStatus<{ id: string }>(
      await createLink(WALLET_A, { target: 'https://example.com' }),
      201,
    )

    const foreignPatch = await handleUpdateLink(
      db(),
      link.id,
      patch({ code: 'stolen' }, await headersFor(WALLET_C)),
      session.config,
    )
    expect(foreignPatch.status).toBe(404)

    const foreignDelete = await handleDeleteLink(
      db(),
      link.id,
      del(await headersFor(WALLET_C)),
      session.config,
    )
    expect(foreignDelete.status).toBe(404)

    const ownDelete = await handleDeleteLink(
      db(),
      link.id,
      del(await headersFor(WALLET_A)),
      session.config,
    )
    expect(ownDelete.status).toBe(204)
  })

  it('refuses a duplicate code and a link to a handle nobody claimed', async () => {
    await seed('alice', WALLET_A)
    await createLink(WALLET_A, { target: 'https://example.com', code: 'mine' })

    const duplicate = await createLink(WALLET_A, { target: 'https://example.org', code: 'mine' })
    expect(duplicate.status).toBe(409)

    const missing = await createLink(WALLET_A, { target: 'ghost' })
    const body = await expectStatus<ApiErrorBody>(missing, 422)
    expect(body.error.fields).toEqual([{ field: 'target', reason: 'NOT_FOUND' }])
  })

  it('retargets an owned link and refuses a private retarget', async () => {
    await seed('alice', WALLET_A)
    const link = await expectStatus<{ id: string; code: string }>(
      await createLink(WALLET_A, { target: 'https://example.com' }),
      201,
    )

    await expectStatus(
      await handleUpdateLink(
        db(),
        link.id,
        patch({ target: 'https://example.org/next' }, await headersFor(WALLET_A)),
        session.config,
      ),
      200,
    )
    expect(await clickShortLink(db(), link.code)).toEqual({
      location: 'https://example.org/next',
    })

    const refused = await handleUpdateLink(
      db(),
      link.id,
      patch({ target: 'https://10.0.0.1/' }, await headersFor(WALLET_A)),
      session.config,
    )
    expect(refused.status).toBe(422)
  })
})
