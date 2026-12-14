/**
 * F-022, F-023, F-030 … F-035 against real D1.
 *
 * The happy paths are the easy half. Most of these tests exist for the abuse
 * cases the roadmap names: a wallet linked to two profiles, an old handle
 * claimed by a stranger, a recovery link used twice, a session revoke that
 * misses a device, a delete that leaves rows behind.
 */

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { handleGetSession } from '../../src/lib/api/auth'
import {
  handleCreateProfile,
  handleDeleteProfile,
  handlePatchProfile,
} from '../../src/lib/api/profile'
import {
  handleLinkWallet,
  handleListWallets,
  handleSetPrimaryWallet,
  handleUnlinkWallet,
} from '../../src/lib/api/wallet'
import { handleExportAccount, handleRenameHandle } from '../../src/lib/api/account'
import {
  handleListSessions,
  handleLogout,
  handleRevokeOtherSessions,
  handleVerify,
} from '../../src/lib/api/session'
import {
  handleCreateInviteCode,
  handleCreateInviteWave,
  handleInviteStatus,
  handleListInvites,
  handleRevokeInviteCode,
} from '../../src/lib/api/invite'
import {
  handleRequestRecovery,
  handleVerifyRecovery,
} from '../../src/lib/api/recovery'
import {
  issueSession,
  recordSession,
  verifyRequestSession,
  type SessionConfig,
} from '../../src/lib/auth/session'
import { buildSiwsMessage } from '../../src/lib/auth/siws'
import { findProfileByHandle, findProfileByOwnerId, type Profile } from '../../src/lib/db/profile'
import { findAliasTarget } from '../../src/lib/db/account'
import { isHandleTaken } from '../../src/lib/db/profile'
import { findNotificationPreference } from '../../src/lib/notification/store'
import { findAccountEmailRecord, handleUpdateEmail } from '../../src/lib/onboarding/account'
import {
  expectStatus,
  patch,
  post,
  truncate,
  type ApiErrorBody,
} from '../helpers/api'
import { memoryKv } from '../helpers/kv'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB
const ORIGIN = 'https://giftro.fun'

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const OTHER_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'

const BASE = { handle: 'niraj', kind: 'USER', displayName: 'NIRAJ KAMDAR', joinedOn: '2021-03-01' }

let session: Awaited<ReturnType<typeof createSessionFixture>>

beforeAll(() => {
  session = createSessionFixture()
})

beforeEach(() => truncate(db()))

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

/** Creates once and returns the profile, failing loudly if it did not. */
async function createProfile(
  wallet = WALLET,
  body: Record<string, unknown> = BASE,
  config = session.config,
): Promise<Profile> {
  return expectStatus<Profile>(
    await handleCreateProfile(db(), post(body, await headersFor(wallet)), config),
    201,
  )
}

/* ── F-022 ─────────────────────────────────────────────────────────────── */

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

function base58Encode(bytes: Uint8Array): string {
  let value = 0n
  for (const byte of bytes) value = value * 256n + BigInt(byte)
  let out = ''
  while (value > 0n) {
    out = BASE58[Number(value % 58n)] + out
    value /= 58n
  }
  for (const byte of bytes) {
    if (byte !== 0) break
    out = `1${out}`
  }
  return out || '1'
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

async function generateWallet() {
  const keys = (await crypto.subtle.generateKey('Ed25519', true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey))
  return { keys, address: base58Encode(raw) }
}

/** A link request proving the new wallet, carrying the owner's session. */
async function linkRequest(
  ownerWallet: string,
  wallet: { address: string; keys: CryptoKeyPair },
  { nonce = 'nonce-1', domain = 'giftro.fun' }: { nonce?: string; domain?: string } = {},
): Promise<Request> {
  const message = buildSiwsMessage({
    domain,
    address: wallet.address,
    nonce,
    issuedAt: new Date().toISOString(),
    uri: ORIGIN,
  })
  const signature = await crypto.subtle.sign(
    'Ed25519',
    wallet.keys.privateKey,
    new TextEncoder().encode(message),
  )

  return post(
    { message, signature: toBase64(new Uint8Array(signature)) },
    {
      cookie: `giftro-session=${encodeURIComponent(await session.walletToken(ownerWallet))}; giftro-nonce=${nonce}`,
    },
  )
}

describe('F-022 multi-wallet linking', () => {
  it('links a proved wallet and lists it beside the primary', async () => {
    await createProfile()
    const second = await generateWallet()

    const linked = await expectStatus<{
      primary: string
      linked: { address: string }[]
    }>(await handleLinkWallet(db(), await linkRequest(WALLET, second), session.config), 201)

    expect(linked.primary).toBe(WALLET)
    expect(linked.linked.map((wallet) => wallet.address)).toEqual([second.address])

    const listed = await expectStatus<{ linked: { address: string }[] }>(
      await handleListWallets(db(), new Request(ORIGIN, { headers: await headersFor(WALLET) }), session.config),
      200,
    )
    expect(listed.linked.map((wallet) => wallet.address)).toEqual([second.address])
  })

  it('lets the linked wallet resolve the profile and edit it', async () => {
    const profile = await createProfile()
    const second = await generateWallet()
    await expectStatus(await handleLinkWallet(db(), await linkRequest(WALLET, second), session.config), 201)

    const seen = await expectStatus<{ profile: Profile | null }>(
      await handleGetSession(
        db(),
        new Request(`${ORIGIN}/api/auth/session`, { headers: authHeaders(await session.walletToken(second.address)) }),
        session.config,
      ),
      200,
    )
    expect(seen.profile?.handle).toBe(profile.handle)

    const edited = await expectStatus<Profile>(
      await handlePatchProfile(
        db(),
        profile.handle,
        patch({ bio: 'edited by a linked wallet' }, authHeaders(await session.walletToken(second.address))),
        session.config,
      ),
      200,
    )
    expect(edited.bio).toBe('edited by a linked wallet')
  })

  it('refuses a signature from a different wallet than the one named', async () => {
    await createProfile()
    const second = await generateWallet()
    const impostor = await generateWallet()

    const request = await linkRequest(WALLET, second)
    const body = (await request.json()) as { message: string; signature: string }
    // Same message (it names `second`), signature from `impostor`.
    const forged = await crypto.subtle.sign(
      'Ed25519',
      impostor.keys.privateKey,
      new TextEncoder().encode(body.message),
    )

    const response = await handleLinkWallet(
      db(),
      post(
        { message: body.message, signature: toBase64(new Uint8Array(forged)) },
        { cookie: `giftro-session=${encodeURIComponent(await session.walletToken(WALLET))}; giftro-nonce=nonce-1` },
      ),
      session.config,
    )
    expect(response.status).toBe(401)
  })

  it('refuses a nonce this browser was not issued', async () => {
    await createProfile()
    const second = await generateWallet()

    const request = await linkRequest(WALLET, second)
    const response = await handleLinkWallet(
      db(),
      new Request(request, { headers: { cookie: `giftro-nonce=some-other-nonce` } }),
      session.config,
    )
    expect(response.status).toBe(401)
  })

  it('refuses a message signed for another host', async () => {
    await createProfile()
    const second = await generateWallet()
    const response = await handleLinkWallet(
      db(),
      await linkRequest(WALLET, second, { domain: 'evil.example' }),
      session.config,
    )
    expect(response.status).toBe(401)
  })

  it('refuses a wallet that already owns another profile', async () => {
    await createProfile()
    await createProfile(OTHER_WALLET, { ...BASE, handle: 'other' })
    const second = await generateWallet()
    // Make `second` the owner of the other profile by a direct primary swap is
    // overkill; link it there first, then try to link it here too.
    await db()
      .prepare('INSERT INTO linked_wallet (profile_id, address, created_at) VALUES (?, ?, ?)')
      .bind(
        (await findProfileByHandle(db(), 'other'))!.id,
        second.address,
        new Date().toISOString(),
      )
      .run()

    const response = await handleLinkWallet(db(), await linkRequest(WALLET, second), session.config)
    const body = await expectStatus<ApiErrorBody>(response, 409)
    expect(body.error.code).toBe('ALREADY_EXISTS')
  })

  it('swaps the primary and keeps the old primary as a link', async () => {
    const profile = await createProfile()
    const second = await generateWallet()
    await handleLinkWallet(db(), await linkRequest(WALLET, second), session.config)

    const swapped = await expectStatus<{ primary: string; linked: { address: string }[] }>(
      await handleSetPrimaryWallet(
        db(),
        second.address,
        new Request(ORIGIN, { headers: await headersFor(WALLET) }),
        session.config,
      ),
      200,
    )
    expect(swapped.primary).toBe(second.address)
    expect(swapped.linked.map((wallet) => wallet.address)).toEqual([WALLET])

    // Both wallets still resolve to the same profile.
    expect((await findProfileByOwnerId(db(), WALLET))?.id).toBe(profile.id)
    expect((await findProfileByOwnerId(db(), second.address))?.id).toBe(profile.id)
  })

  it('unlinks a secondary but never the primary', async () => {
    await createProfile()
    const second = await generateWallet()
    await handleLinkWallet(db(), await linkRequest(WALLET, second), session.config)

    const primaryAttempt = await handleUnlinkWallet(
      db(),
      WALLET,
      new Request(ORIGIN, { headers: await headersFor(WALLET) }),
      session.config,
    )
    expect(primaryAttempt.status).toBe(409)

    await expectStatus(
      await handleUnlinkWallet(
        db(),
        second.address,
        new Request(ORIGIN, { headers: await headersFor(WALLET) }),
        session.config,
      ),
      204,
    )
    expect(await findProfileByOwnerId(db(), second.address)).toBeNull()
  })

  it('revokes the unlinked wallet’s sessions', async () => {
    const kv = memoryKv()
    const config: SessionConfig = { ...session.config, revocations: kv }
    await createProfile(WALLET, BASE, config)
    const second = await generateWallet()
    await handleLinkWallet(db(), await linkRequest(WALLET, second), config)

    const secondToken = await issueSession(second.address, session.config.secret)
    const requestWith = (token: string) =>
      new Request(ORIGIN, { headers: authHeaders(token) })
    expect(await verifyRequestSession(requestWith(secondToken), config)).not.toBeNull()

    await handleUnlinkWallet(db(), second.address, requestWith(await session.walletToken(WALLET)), config)

    expect(await verifyRequestSession(requestWith(secondToken), config)).toBeNull()
  })

  it('requires a session to link at all', async () => {
    await createProfile()
    const second = await generateWallet()
    const request = await linkRequest(WALLET, second)
    const anonymous = new Request(request, {
      headers: { cookie: 'giftro-nonce=nonce-1' },
    })

    expect((await handleLinkWallet(db(), anonymous, session.config)).status).toBe(401)
  })
})

/* ── F-023 ─────────────────────────────────────────────────────────────── */

describe('F-023 session list and revoke-other-devices', () => {
  const configWith = (kv: ReturnType<typeof memoryKv>): SessionConfig => ({
    ...session.config,
    revocations: kv,
    sessions: kv,
  })

  const cookieFor = (token: string) => ({ cookie: `giftro-session=${encodeURIComponent(token)}` })

  it('lists this browser as current and no other', async () => {
    const kv = memoryKv()
    const config = configWith(kv)
    const token = await issueSession(WALLET, session.config.secret)
    await recordSession(config, token, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120 Safari/537')

    const body = await expectStatus<{
      sessions: { current: boolean; userAgent: string | null }[]
    }>(
      await handleListSessions(new Request(ORIGIN, { headers: cookieFor(token) }), config),
      200,
    )

    expect(body.sessions).toHaveLength(1)
    expect(body.sessions[0]).toMatchObject({ current: true, userAgent: 'Chrome on macOS' })
  })

  it('revokes every other device and re-issues this one', async () => {
    const kv = memoryKv()
    const config = configWith(kv)
    const current = await issueSession(WALLET, session.config.secret)
    const other = await issueSession(WALLET, session.config.secret, Date.now() - 1000)
    await recordSession(config, current, 'current')
    await recordSession(config, other, 'other')

    const response = await handleRevokeOtherSessions(
      new Request(ORIGIN, { headers: cookieFor(current) }),
      config,
    )
    expect(response.status).toBe(200)
    const cookie = response.headers
      .getSetCookie()
      .find((value) => value.startsWith('giftro-session='))!
    const fresh = decodeURIComponent(cookie.split(';')[0].split('=')[1])

    // Old tokens are dead; the replacement is the one live session.
    expect(await verifyRequestSession(new Request(ORIGIN, { headers: cookieFor(current) }), config)).toBeNull()
    expect(await verifyRequestSession(new Request(ORIGIN, { headers: cookieFor(other) }), config)).toBeNull()
    expect(await verifyRequestSession(new Request(ORIGIN, { headers: cookieFor(fresh) }), config)).toEqual({
      address: WALLET,
    })

    const listed = await expectStatus<{ sessions: { current: boolean }[] }>(
      await handleListSessions(new Request(ORIGIN, { headers: cookieFor(fresh) }), config),
      200,
    )
    expect(listed.sessions).toHaveLength(1)
    expect(listed.sessions[0].current).toBe(true)
  })

  it('is owner-only: no cookie is 401 for both endpoints', async () => {
    const config = configWith(memoryKv())
    expect((await handleListSessions(new Request(ORIGIN), config)).status).toBe(401)
    expect((await handleRevokeOtherSessions(new Request(ORIGIN), config)).status).toBe(401)
  })

  it('drops the device from the list on logout', async () => {
    const kv = memoryKv()
    const config = configWith(kv)
    const token = await issueSession(WALLET, session.config.secret)
    await recordSession(config, token, 'UA')

    await handleLogout(new Request(ORIGIN, { headers: cookieFor(token) }), config)

    expect(await verifyRequestSession(new Request(ORIGIN, { headers: cookieFor(token) }), config)).toBeNull()
    const listed = await expectStatus<ApiErrorBody>(
      await handleListSessions(new Request(ORIGIN, { headers: cookieFor(token) }), config),
      401,
    )
    expect(listed.error.code).toBe('UNAUTHORIZED')
  })

  it('records the session a real sign-in issues', async () => {
    const kv = memoryKv()
    const config = configWith(kv)
    const wallet = await generateWallet()
    const nonce = 'sign-in-nonce'
    const issuedAt = new Date().toISOString()
    const message = buildSiwsMessage({
      domain: 'giftro.fun',
      address: wallet.address,
      nonce,
      issuedAt,
      uri: ORIGIN,
    })
    const signature = await crypto.subtle.sign(
      'Ed25519',
      wallet.keys.privateKey,
      new TextEncoder().encode(message),
    )

    const response = await handleVerify(
      db(),
      post(
        { message, signature: toBase64(new Uint8Array(signature)) },
        { cookie: `giftro-nonce=${nonce}`, 'user-agent': 'Mozilla/5.0 (iPhone) Safari/605' },
      ),
      config,
    )
    expect(response.status).toBe(200)

    const cookie = response.headers
      .getSetCookie()
      .find((value) => value.startsWith('giftro-session='))!
    const token = decodeURIComponent(cookie.split(';')[0].split('=')[1])

    const listed = await expectStatus<{ sessions: { current: boolean; userAgent: string | null }[] }>(
      await handleListSessions(new Request(ORIGIN, { headers: cookieFor(token) }), config),
      200,
    )
    expect(listed.sessions).toEqual([
      expect.objectContaining({ current: true, userAgent: 'Safari on iOS' }),
    ])
  })
})

/* ── F-030 / F-032 ─────────────────────────────────────────────────────── */

describe('F-030 export', () => {
  it('exports the profile, quests, wallets and the requester’s email', async () => {
    const profile = await createProfile()
    // Email is its own endpoint, not a profile patch.
    await handleUpdateEmail(
      db(),
      patch({ email: 'niraj@example.dev' }, await headersFor(WALLET)),
      session.config,
    )
    await db()
      .prepare(
        `INSERT INTO quest (id, profile_id, type, status, title, created_at, updated_at)
         VALUES ('q1', ?, 'PROJECT', 'SHIPPED', 'A QUEST', 'x', 'x')`,
      )
      .bind(profile.id)
      .run()

    const response = await handleExportAccount(
      db(),
      new Request(ORIGIN, { headers: await headersFor(WALLET) }),
      session.config,
      '2026-12-13T00:00:00.000Z',
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('content-disposition')).toContain('attachment')
    expect(response.headers.get('cache-control')).toBe('no-store')

    const body = (await response.json()) as {
      account: { email: string | null }
      profile: { handle: string }
      quests: { id: string }[]
      wallets: { primary: string }
    }
    expect(body.profile.handle).toBe('niraj')
    expect(body.quests.map((quest) => quest.id)).toEqual(['q1'])
    expect(body.wallets.primary).toBe(WALLET)
    expect(body.account.email).toBe('niraj@example.dev')
  })

  it('never exports somebody else’s email', async () => {
    const first = await createProfile()
    const second = await createProfile(OTHER_WALLET, { ...BASE, handle: 'other' })

    await handleUpdateEmail(db(), patch({ email: 'first@example.dev' }, await headersFor(WALLET)), session.config)
    await handleUpdateEmail(
      db(),
      patch({ email: 'second@example.dev' }, await headersFor(OTHER_WALLET)),
      session.config,
    )

    const mine = (await (
      await handleExportAccount(
        db(),
        new Request(ORIGIN, { headers: await headersFor(OTHER_WALLET) }),
        session.config,
      )
    ).json()) as { account: { email: string | null }; profile: { id: string } }

    expect(mine.profile.id).toBe(second.id)
    expect(mine.account.email).toBe('second@example.dev')
    expect(JSON.stringify(mine)).not.toContain('first@example.dev')
    void first
  })

  it('requires a session', async () => {
    expect(
      (await handleExportAccount(db(), new Request(ORIGIN), session.config)).status,
    ).toBe(401)
  })
})

describe('F-032 handle rename', () => {
  it('renames, keeps the old URL redirecting, and never frees it for a stranger', async () => {
    const profile = await createProfile()

    const renamed = await expectStatus<Profile>(
      await handleRenameHandle(
        db(),
        post({ handle: 'niraj-k' }, await headersFor(WALLET)),
        session.config,
      ),
      200,
    )
    expect(renamed.handle).toBe('niraj-k')

    // The alias resolves to the profile...
    expect((await findAliasTarget(db(), 'niraj'))?.handle).toBe('niraj-k')
    // ...and the old handle is not available to anybody.
    expect(await isHandleTaken(db(), 'niraj')).toBe(true)

    const conflict = await handleCreateProfile(
      db(),
      post({ ...BASE, handle: 'niraj' }, await headersFor(OTHER_WALLET)),
      session.config,
    )
    const body = await expectStatus<ApiErrorBody>(conflict, 409)
    expect(body.error.code).toBe('HANDLE_TAKEN')
    void profile
  })

  it('refuses to rename into somebody else’s alias', async () => {
    await createProfile()
    await handleRenameHandle(db(), post({ handle: 'niraj-k' }, await headersFor(WALLET)), session.config)

    const second = await createProfile(OTHER_WALLET, { ...BASE, handle: 'other' })
    const response = await handleRenameHandle(
      db(),
      post({ handle: 'niraj' }, await headersFor(OTHER_WALLET)),
      session.config,
    )
    expect(response.status).toBe(409)
    void second
  })

  it('refuses a taken handle and a reserved one', async () => {
    await createProfile()
    await createProfile(OTHER_WALLET, { ...BASE, handle: 'other' })

    expect(
      (
        await handleRenameHandle(
          db(),
          post({ handle: 'other' }, await headersFor(WALLET)),
          session.config,
        )
      ).status,
    ).toBe(409)

    const reserved = await handleRenameHandle(
      db(),
      post({ handle: 'admin' }, await headersFor(WALLET)),
      session.config,
    )
    const body = await expectStatus<ApiErrorBody>(reserved, 422)
    expect(body.error.fields).toEqual([{ field: 'handle', reason: 'RESERVED' }])
  })

  it('caps renames per window', async () => {
    await createProfile()

    await expectStatus(
      await handleRenameHandle(db(), post({ handle: 'niraj-1' }, await headersFor(WALLET)), session.config),
      200,
    )
    await expectStatus(
      await handleRenameHandle(db(), post({ handle: 'niraj-2' }, await headersFor(WALLET)), session.config),
      200,
    )
    const third = await handleRenameHandle(
      db(),
      post({ handle: 'niraj-3' }, await headersFor(WALLET)),
      session.config,
    )
    expect(third.status).toBe(429)
  })

  it('releases aliases when the profile is deleted', async () => {
    await createProfile()
    await handleRenameHandle(db(), post({ handle: 'niraj-k' }, await headersFor(WALLET)), session.config)

    await expectStatus(
      await handleDeleteProfile(
        db(),
        'niraj-k',
        new Request(ORIGIN, {
          method: 'DELETE',
          headers: { ...(await headersFor(WALLET)), 'content-type': 'application/json' },
          body: JSON.stringify({ confirmHandle: 'niraj-k' }),
        }),
        session.config,
      ),
      204,
    )

    expect(await findAliasTarget(db(), 'niraj')).toBeNull()
    expect(await isHandleTaken(db(), 'niraj')).toBe(false)
  })
})

/* ── F-031 ────────────────────────────────────────────────────────────── */

describe('F-031 delete account', () => {
  const deleteRequest = async (wallet: string, confirmHandle?: unknown) =>
    new Request(ORIGIN, {
      method: 'DELETE',
      headers: { ...(await headersFor(wallet)), 'content-type': 'application/json' },
      body: JSON.stringify(confirmHandle === undefined ? {} : { confirmHandle }),
    })

  it('requires the handle to be typed, exactly', async () => {
    await createProfile()

    expect(
      (await handleDeleteProfile(db(), 'niraj', await deleteRequest(WALLET), session.config)).status,
    ).toBe(422)
    expect(
      (
        await handleDeleteProfile(
          db(),
          'niraj',
          await deleteRequest(WALLET, 'someone-else'),
          session.config,
        )
      ).status,
    ).toBe(422)
    expect(await findProfileByHandle(db(), 'niraj')).not.toBeNull()

    await expectStatus(
      await handleDeleteProfile(
        db(),
        'niraj',
        await deleteRequest(WALLET, 'NIRAJ'),
        session.config,
      ),
      204,
    )
    expect(await findProfileByHandle(db(), 'niraj')).toBeNull()
  })

  it('refuses somebody else’s profile', async () => {
    await createProfile()
    const response = await handleDeleteProfile(
      db(),
      'niraj',
      await deleteRequest(OTHER_WALLET, 'niraj'),
      session.config,
    )
    expect(response.status).toBe(403)
  })

  it('leaves no orphan rows and releases the handle', async () => {
    const profile = await createProfile()
    const second = await generateWallet()
    await handleLinkWallet(db(), await linkRequest(WALLET, second), session.config)
    await handleRenameHandle(db(), post({ handle: 'niraj-k' }, await headersFor(WALLET)), session.config)

    await handleUpdateEmail(db(), patch({ email: 'gone@example.dev' }, await headersFor(WALLET)), session.config)

    await db()
      .prepare(
        `INSERT INTO quest (id, profile_id, type, status, title, created_at, updated_at)
         VALUES ('q1', ?, 'PROJECT', 'SHIPPED', 'X', 'x', 'x')`,
      )
      .bind(profile.id)
      .run()

    await db()
      .prepare(
        `INSERT INTO recovery_token (id, profile_id, token_hash, created_at, expires_at)
         VALUES ('r1', ?, 'hash', 'x', '2999-01-01')`,
      )
      .bind(profile.id)
      .run()

    expect(
      (
        await handleDeleteProfile(
          db(),
          'niraj-k',
          await deleteRequest(WALLET, 'niraj-k'),
          session.config,
        )
      ).status,
    ).toBe(204)

    const counts = await db()
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM quest WHERE profile_id = ?)          AS quests,
           (SELECT COUNT(*) FROM account_email WHERE profile_id = ?)   AS emails,
           (SELECT COUNT(*) FROM linked_wallet WHERE profile_id = ?)   AS wallets,
           (SELECT COUNT(*) FROM handle_alias WHERE profile_id = ?)    AS aliases,
           (SELECT COUNT(*) FROM recovery_token WHERE profile_id = ?)  AS recoveries`,
      )
      .bind(profile.id, profile.id, profile.id, profile.id, profile.id)
      .first<Record<string, number>>()

    expect(counts).toEqual({ quests: 0, emails: 0, wallets: 0, aliases: 0, recoveries: 0 })

    // The handle is free again, for anybody.
    await expectStatus(
      await handleCreateProfile(
        db(),
        post({ ...BASE, handle: 'niraj-k' }, await headersFor(OTHER_WALLET)),
        session.config,
      ),
      201,
    )
  })

  it('revokes every controlling wallet’s sessions', async () => {
    const kv = memoryKv()
    const config: SessionConfig = { ...session.config, revocations: kv }
    await createProfile(WALLET, BASE, config)
    const second = await generateWallet()
    await handleLinkWallet(db(), await linkRequest(WALLET, second), config)

    const primaryToken = await issueSession(WALLET, session.config.secret)
    const secondToken = await issueSession(second.address, session.config.secret)

    await handleDeleteProfile(
      db(),
      'niraj',
      new Request(ORIGIN, {
        method: 'DELETE',
        headers: { ...(await headersFor(WALLET)), 'content-type': 'application/json' },
        body: JSON.stringify({ confirmHandle: 'niraj' }),
      }),
      config,
    )

    const requestWith = (token: string) => new Request(ORIGIN, { headers: authHeaders(token) })
    expect(await verifyRequestSession(requestWith(primaryToken), config)).toBeNull()
    expect(await verifyRequestSession(requestWith(secondToken), config)).toBeNull()
  })
})

/* ── F-033 ────────────────────────────────────────────────────────────── */

describe('F-033 notification preferences', () => {
  it('defaults to in-app on, email off, and stores a patch', async () => {
    const profile = await createProfile()
    expect(await findNotificationPreference(db(), profile.id)).toEqual({
      inApp: true,
      email: false,
    })

    await db()
      .prepare(
        `INSERT INTO notification_preference (profile_id, in_app, email, updated_at)
         VALUES (?, 0, 1, 'x')`,
      )
      .bind(profile.id)
      .run()

    expect(await findNotificationPreference(db(), profile.id)).toEqual({
      inApp: false,
      email: true,
    })
  })
})

/* ── F-034 ────────────────────────────────────────────────────────────── */

describe('F-034 invite codes', () => {
  const adminRequest = (body: unknown) => post(body, { 'user-agent': 'test' })

  async function makeWave(gated: boolean): Promise<string> {
    const wave = await expectStatus<{ id: string }>(
      await handleCreateInviteWave(db(), adminRequest({ name: 'Beta', gated }), 'dev'),
      201,
    )
    return wave.id
  }

  async function makeCode(waveId: string, maxUses = 1): Promise<string> {
    const created = await expectStatus<{ code: string }>(
      await handleCreateInviteCode(db(), adminRequest({ waveId, maxUses }), 'dev'),
      201,
    )
    return created.code
  }

  it('stays open with no gated wave, and accepts an optional code', async () => {
    expect(
      await expectStatus<{ required: boolean }>(await handleInviteStatus(db()), 200),
    ).toEqual({ required: false })

    const waveId = await makeWave(false)
    const code = await makeCode(waveId)

    await expectStatus(
      await handleCreateProfile(db(), post({ ...BASE, inviteCode: code }, await headersFor(WALLET)), session.config),
      201,
    )

    const redeemed = await db()
      .prepare('SELECT COUNT(*) AS n FROM invite_redemption')
      .first<{ n: number }>()
    expect(redeemed?.n).toBe(1)
  })

  it('requires a code once a gated wave exists', async () => {
    await makeWave(true)

    const status = await expectStatus<{ required: boolean }>(await handleInviteStatus(db()), 200)
    expect(status.required).toBe(true)

    const missing = await handleCreateProfile(
      db(),
      post(BASE, await headersFor(WALLET)),
      session.config,
    )
    const body = await expectStatus<ApiErrorBody>(missing, 422)
    expect(body.error.fields).toEqual([{ field: 'inviteCode', reason: 'REQUIRED' }])

    const invalid = await handleCreateProfile(
      db(),
      post({ ...BASE, inviteCode: 'GIFTRO-NOPE' }, await headersFor(WALLET)),
      session.config,
    )
    expect((await expectStatus<ApiErrorBody>(invalid, 422)).error.fields).toEqual([
      { field: 'inviteCode', reason: 'INVALID' },
    ])
  })

  it('accepts a valid code once per seat', async () => {
    const waveId = await makeWave(true)
    const code = await makeCode(waveId, 1)

    await expectStatus(
      await handleCreateProfile(db(), post({ ...BASE, inviteCode: code }, await headersFor(WALLET)), session.config),
      201,
    )

    const second = await handleCreateProfile(
      db(),
      post({ ...BASE, handle: 'other', inviteCode: code }, await headersFor(OTHER_WALLET)),
      session.config,
    )
    expect((await expectStatus<ApiErrorBody>(second, 422)).error.fields).toEqual([
      { field: 'inviteCode', reason: 'INVALID' },
    ])
  })

  it('refuses a revoked or expired code', async () => {
    const waveId = await makeWave(false)
    const code = await makeCode(waveId)

    const { results } = await db()
      .prepare('SELECT id FROM invite_code')
      .all<{ id: string }>()
    await expectStatus(await handleRevokeInviteCode(db(), results[0].id), 200)

    const revoked = await handleCreateProfile(
      db(),
      post({ ...BASE, inviteCode: code }, await headersFor(WALLET)),
      session.config,
    )
    expect(revoked.status).toBe(422)

    // An expired row, inserted directly: the handler's clock is "now".
    const { hashInviteCode } = await import('../../src/lib/invite/code')
    await db()
      .prepare(
        `INSERT INTO invite_code (id, wave_id, code_hash, max_uses, expires_at, created_at)
         VALUES ('c2', ?, ?, 5, '2000-01-01T00:00:00.000Z', 'x')`,
      )
      .bind(waveId, await hashInviteCode('GIFTRO-OLD'))
      .run()

    const expired = await handleCreateProfile(
      db(),
      post({ ...BASE, inviteCode: 'GIFTRO-OLD' }, await headersFor(WALLET)),
      session.config,
    )
    expect(expired.status).toBe(422)
  })

  it('does not burn a code when the handle is taken', async () => {
    await createProfile()
    const waveId = await makeWave(false)
    const code = await makeCode(waveId)

    const response = await handleCreateProfile(
      db(),
      post({ ...BASE, handle: 'niraj', inviteCode: code }, await headersFor(OTHER_WALLET)),
      session.config,
    )
    expect(response.status).toBe(409)

    const redeemed = await db()
      .prepare('SELECT COUNT(*) AS n FROM invite_redemption')
      .first<{ n: number }>()
    expect(redeemed?.n).toBe(0)
  })

  it('returns the invite seat when the profile is deleted', async () => {
    const waveId = await expectStatus<{ id: string }>(
      await handleCreateInviteWave(db(), post({ name: 'Beta' }, {}), 'dev'),
      201,
    )
    const { code } = await expectStatus<{ code: string }>(
      await handleCreateInviteCode(db(), post({ waveId: waveId.id, maxUses: 1 }, {}), 'dev'),
      201,
    )

    await expectStatus(
      await handleCreateProfile(
        db(),
        post({ ...BASE, inviteCode: code }, await headersFor(WALLET)),
        session.config,
      ),
      201,
    )

    await expectStatus(
      await handleDeleteProfile(
        db(),
        'niraj',
        new Request(ORIGIN, {
          method: 'DELETE',
          headers: { ...(await headersFor(WALLET)), 'content-type': 'application/json' },
          body: JSON.stringify({ confirmHandle: 'niraj' }),
        }),
        session.config,
      ),
      204,
    )

    const redeemed = await db()
      .prepare('SELECT COUNT(*) AS n FROM invite_redemption')
      .first<{ n: number }>()
    expect(redeemed?.n).toBe(0)

    // The seat is usable again by somebody else.
    await expectStatus(
      await handleCreateProfile(
        db(),
        post({ ...BASE, handle: 'other', inviteCode: code }, await headersFor(OTHER_WALLET)),
        session.config,
      ),
      201,
    )
  })

  it('lists waves with their codes and use counts', async () => {
    const waveId = await makeWave(false)
    const code = await makeCode(waveId, 2)
    await handleCreateProfile(
      db(),
      post({ ...BASE, inviteCode: code }, await headersFor(WALLET)),
      session.config,
    )

    const listed = await expectStatus<{
      waves: { id: string; codes: { uses: number; maxUses: number; revokedAt: string | null }[] }[]
    }>(await handleListInvites(db()), 200)

    expect(listed.waves).toHaveLength(1)
    expect(listed.waves[0].codes[0]).toMatchObject({ uses: 1, maxUses: 2, revokedAt: null })
  })
})

/* ── The schema is the constraint, not only the handlers ──────────────── */

describe('schema guards', () => {
  const LINKED_WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'

  it('refuses an alias that shadows a live profile', async () => {
    const profile = await createProfile()
    await expect(
      db()
        .prepare('INSERT INTO handle_alias (handle, profile_id, created_at) VALUES (?, ?, ?)')
        .bind('niraj', profile.id, 'x')
        .run(),
    ).rejects.toThrow(/in use/i)
  })

  it('refuses a new profile at an alias handle', async () => {
    await createProfile()
    await handleRenameHandle(db(), post({ handle: 'niraj-k' }, await headersFor(WALLET)), session.config)

    await expect(
      db()
        .prepare(
          `INSERT INTO profile (id, handle, kind, display_name, joined_on, created_at, updated_at)
           VALUES ('x1', 'niraj', 'USER', 'IMPOSTOR', 'x', 'x', 'x')`,
        )
        .run(),
    ).rejects.toThrow(/alias/i)
  })

  it('refuses linking the wallet that already owns the profile', async () => {
    const profile = await createProfile()
    await expect(
      db()
        .prepare('INSERT INTO linked_wallet (profile_id, address, created_at) VALUES (?, ?, ?)')
        .bind(profile.id, WALLET, 'x')
        .run(),
    ).rejects.toThrow(/already owns/i)
  })

  it('refuses a primary swap onto a wallet linked to another profile', async () => {
    const first = await createProfile()
    const second = await createProfile(OTHER_WALLET, { ...BASE, handle: 'other' })

    await db()
      .prepare('INSERT INTO linked_wallet (profile_id, address, created_at) VALUES (?, ?, ?)')
      .bind(second.id, LINKED_WALLET, 'x')
      .run()

    await expect(
      db().prepare('UPDATE profile SET owner_id = ? WHERE id = ?').bind(LINKED_WALLET, first.id).run(),
    ).rejects.toThrow(/linked to another/i)
  })

  it('refuses a second redemption for one profile', async () => {
    const profile = await createProfile()
    const wave = await expectStatus<{ id: string }>(
      await handleCreateInviteWave(db(), post({ name: 'Beta' }, {}), 'dev'),
      201,
    )
    await expectStatus(
      await handleCreateInviteCode(db(), post({ waveId: wave.id, maxUses: 5 }, {}), 'dev'),
      201,
    )
    const { results } = await db().prepare('SELECT id FROM invite_code').all<{ id: string }>()

    await db()
      .prepare('INSERT INTO invite_redemption (code_id, profile_id, redeemed_at) VALUES (?, ?, ?)')
      .bind(results[0].id, profile.id, 'x')
      .run()

    await expect(
      db()
        .prepare('INSERT INTO invite_redemption (code_id, profile_id, redeemed_at) VALUES (?, ?, ?)')
        .bind(results[0].id, profile.id, 'x')
        .run(),
    ).rejects.toThrow()
  })
})


describe('F-035 email magic-link recovery', () => {
  const TOKEN = /token=([A-Za-z0-9_-]+)/

  async function setEmail(profile: Profile, email: string): Promise<void> {
    await handleUpdateEmail(db(), patch({ email }, await headersFor(WALLET)), session.config)
    void profile
  }

  async function requestLink(email: string): Promise<Response> {
    return handleRequestRecovery(db(), post({ email }), session.config)
  }

  async function outboxTokens(profileId: string): Promise<string[]> {
    const { results } = await db()
      .prepare('SELECT body FROM notification_outbox WHERE profile_id = ? ORDER BY created_at')
      .bind(profileId)
      .all<{ body: string }>()
    return results.map((row) => TOKEN.exec(row.body)?.[1] ?? '')
  }

  it('queues one email per profile and signs the link’s owner in once', async () => {
    const profile = await createProfile()
    await setEmail(profile, 'recover@example.dev')

    const requested = await expectStatus<{ ok: boolean }>(await requestLink('recover@example.dev'), 200)
    expect(requested.ok).toBe(true)

    const tokens = await outboxTokens(profile.id)
    expect(tokens).toHaveLength(1)

    const verified = await handleVerifyRecovery(db(), post({ token: tokens[0] }), session.config)
    expect(verified.status).toBe(200)
    const cookie = verified.headers.get('set-cookie')!
    const token = decodeURIComponent(cookie.split(';')[0].split('=')[1])
    expect(await verifyRequestSession(new Request(ORIGIN, { headers: authHeaders(token) }), session.config)).toEqual({
      address: WALLET,
    })

    // Replay is refused, and the second call changes nothing.
    expect((await handleVerifyRecovery(db(), post({ token: tokens[0] }), session.config)).status).toBe(400)
  })

  it('answers identically for an unknown address and writes nothing', async () => {
    await createProfile()

    const response = await requestLink('nobody@example.dev')
    await expectStatus<{ ok: boolean }>(response, 200)

    const count = await db()
      .prepare('SELECT COUNT(*) AS n FROM notification_outbox')
      .first<{ n: number }>()
    expect(count?.n).toBe(0)
  })

  it('refuses an expired link even though it was never used', async () => {
    const profile = await createProfile()
    const { hashRecoveryToken, generateRecoveryToken } = await import('../../src/lib/recovery/token')
    const raw = generateRecoveryToken()

    await db()
      .prepare(
        `INSERT INTO recovery_token (id, profile_id, token_hash, created_at, expires_at)
         VALUES ('r1', ?, ?, 'x', '2000-01-01T00:00:00.000Z')`,
      )
      .bind(profile.id, await hashRecoveryToken(raw))
      .run()

    expect((await handleVerifyRecovery(db(), post({ token: raw }), session.config)).status).toBe(400)
  })

  it('refuses a made-up token', async () => {
    await createProfile()
    expect(
      (await handleVerifyRecovery(db(), post({ token: 'not-a-real-token' }), session.config)).status,
    ).toBe(400)
  })

  it('marks the address verified only when its own link is spent', async () => {
    const profile = await createProfile()
    await setEmail(profile, 'prove@example.dev')
    expect((await findAccountEmailRecord(db(), profile.id))?.verifiedAt).toBeNull()

    await requestLink('prove@example.dev')
    const [token] = await outboxTokens(profile.id)
    expect((await handleVerifyRecovery(db(), post({ token }), session.config)).status).toBe(200)

    expect((await findAccountEmailRecord(db(), profile.id))?.verifiedAt).not.toBeNull()
  })

  it('does not verify an address that changed after the link was mailed', async () => {
    const profile = await createProfile()
    await setEmail(profile, 'old@example.dev')

    await requestLink('old@example.dev')
    const [token] = await outboxTokens(profile.id)

    // The old link still signs in (it was valid when issued), but its proof is
    // about the old inbox and must not carry over to the new address.
    await setEmail(profile, 'new@example.dev')
    expect((await handleVerifyRecovery(db(), post({ token }), session.config)).status).toBe(200)

    expect((await findAccountEmailRecord(db(), profile.id))?.verifiedAt).toBeNull()
  })

  it('does not verify anything with an expired link', async () => {
    const profile = await createProfile()
    await setEmail(profile, 'prove@example.dev')

    const { hashRecoveryToken, generateRecoveryToken } = await import('../../src/lib/recovery/token')
    const raw = generateRecoveryToken()
    await db()
      .prepare(
        `INSERT INTO recovery_token (id, profile_id, token_hash, created_at, expires_at)
         VALUES ('expired-verify', ?, ?, 'x', '2000-01-01T00:00:00.000Z')`,
      )
      .bind(profile.id, await hashRecoveryToken(raw))
      .run()

    expect((await handleVerifyRecovery(db(), post({ token: raw }), session.config)).status).toBe(400)
    expect((await findAccountEmailRecord(db(), profile.id))?.verifiedAt).toBeNull()
  })

  it('rejects an invalid address before touching the outbox', async () => {
    const response = await requestLink('not-an-email')
    expect(response.status).toBe(422)
  })
})
