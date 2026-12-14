/**
 * Badge minting and the dispute flag against real D1, with DAS stubbed.
 *
 * `mint-das.test.ts` covers reading DAS responses; what is under test here is
 * the endpoint's reaction to them -- and the one thing that makes badge minting
 * different from profile minting: the org signs, but the RECIPIENT must own the
 * asset, and the asset must be the one this badge's metadata names.
 *
 * Disputes are the other half: who may open one, who may not, and that an
 * admin's clear is a flag change rather than a revocation.
 */

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { handleCreateProfile } from '../../src/lib/api/profile'
import {
  handleCreateBadgeTemplate,
  handleIssueBadge,
  handleRevokeBadge,
} from '../../src/lib/api/badge'
import {
  handleAdminDecideBadgeDispute,
  handleGetBadgeMintTarget,
  handleListBadgeDisputes,
  handleOpenBadgeDispute,
  handlePostBadgeMint,
} from '../../src/lib/api/badgeMint'
import { findBadgeById, type Badge, type BadgeTemplate } from '../../src/lib/db/badge'
import { badgeMetadataPath, type MintServerConfig } from '../../src/lib/mint/config'
import type { Profile } from '../../src/lib/db/profile'
import { expectStatus, post, truncate, type ApiErrorBody } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const ORG_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'
const RECIPIENT_WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const STRANGER_WALLET = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1'
const OTHER_ORG_WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'

const ASSET = 'DGNAqCCHypUq5kQhRhxXpUj5pxxSpAqiXhbcWQCyaS1v'
const SIGNATURE =
  '5j7s6NiJS3JAkvgkoc18WVAsiSaci2pxB2A6ueCJP4tprA2TFg9wSyTLeYouxPBJEMzJinENTkpA52YStRW5Dia7'

const CONFIG: MintServerConfig = {
  cluster: 'devnet',
  rpcUrl: 'https://rpc.test/das',
  publicRpcUrl: 'https://api.devnet.solana.com',
  treasury: 'TREZ5vB9pXvqPhFYPD4T8xQ2fYyYbTLKZ8dqVJ3nMwR',
  collection: null,
  priceKeys: {},
}

let session: ReturnType<typeof createSessionFixture>

beforeAll(() => {
  session = createSessionFixture()
})

const headersFor = async (wallet: string) => authHeaders(await session.walletToken(wallet))

const createProfile = async (
  handle: string,
  kind: 'USER' | 'ORG',
  wallet: string,
): Promise<Profile> => {
  const response = await handleCreateProfile(
    db(),
    post(
      { handle, kind, displayName: handle.toUpperCase(), joinedOn: '2026-01-01' },
      await headersFor(wallet),
    ),
    session.config,
  )
  return expectStatus<Profile>(response, 201)
}

/** One template per call: the unique index is (template, recipient). */
let templateSeq = 0
const addTemplate = async (): Promise<BadgeTemplate> => {
  templateSeq += 1
  return expectStatus<BadgeTemplate>(
    await handleCreateBadgeTemplate(
      db(),
      'superteam-th',
      post(
        { kind: 'MEMBERSHIP', name: `CORE CONTRIBUTOR ${templateSeq}` },
        await headersFor(ORG_WALLET),
      ),
      session.config,
    ),
    201,
  )
}

const issueToRecipient = async (): Promise<Badge> =>
  expectStatus<Badge>(
    await handleIssueBadge(
      db(),
      'superteam-th',
      post(
        { templateId: (await addTemplate()).id, recipient: 'niraj' },
        await headersFor(ORG_WALLET),
      ),
      session.config,
    ),
    201,
  )

beforeEach(async () => {
  templateSeq = 0
  await truncate(db())
  await createProfile('superteam-th', 'ORG', ORG_WALLET)
  await createProfile('niraj', 'USER', RECIPIENT_WALLET)
})

/** A DAS `getAsset` result for a correctly minted soulbound badge. */
function dasOk(badgeId: string, overrides: Record<string, unknown> = {}) {
  return {
    result: {
      id: ASSET,
      burnt: false,
      content: { json_uri: `https://giftro.fun${badgeMetadataPath(badgeId)}` },
      ownership: { owner: RECIPIENT_WALLET },
      grouping: [],
      plugins: {
        permanent_freeze_delegate: { data: { frozen: true }, authority: { type: 'None' } },
      },
      ...overrides,
    },
  }
}

function stubRpc(payload: unknown, ok = true): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(payload), { status: ok ? 200 : 500 })) as unknown as typeof fetch
}

const mint = async (badge: Badge, wallet: string, payload?: unknown) =>
  handlePostBadgeMint(
    db(),
    'superteam-th',
    badge.id,
    post({ asset: ASSET, signature: SIGNATURE }, await headersFor(wallet)),
    session.config,
    CONFIG,
    stubRpc(payload ?? dasOk(badge.id)),
  )

describe('badge mint target', () => {
  it('hands the browser the public config and the badge-keyed metadata path', async () => {
    const badge = await issueToRecipient()
    const response = await handleGetBadgeMintTarget(
      db(),
      'superteam-th',
      badge.id,
      post({}, await headersFor(ORG_WALLET)),
      session.config,
      CONFIG,
    )
    const target = await expectStatus<{
      config: Record<string, unknown>
      metadataPath: string
      assetName: string
      recipientWallet: string
    }>(response, 200)

    expect(target.metadataPath).toBe(badgeMetadataPath(badge.id))
    expect(target.recipientWallet).toBe(RECIPIENT_WALLET)
    expect(target.assetName.startsWith('CORE CONTRIBUTOR')).toBe(true)
    // The server's DAS endpoint and the treasury are not the browser's business
    // here -- there is no donation in a badge mint.
    expect(JSON.stringify(target.config)).not.toContain('rpc.test')
  })

  it('refuses a member of another org', async () => {
    await createProfile('other-org', 'ORG', OTHER_ORG_WALLET)
    const badge = await issueToRecipient()
    const response = await handleGetBadgeMintTarget(
      db(),
      'superteam-th',
      badge.id,
      post({}, await headersFor(OTHER_ORG_WALLET)),
      session.config,
      CONFIG,
    )
    await expectStatus(response, 403)
  })

  it('refuses an already-minted badge', async () => {
    const badge = await issueToRecipient()
    await mint(badge, ORG_WALLET)
    const response = await handleGetBadgeMintTarget(
      db(),
      'superteam-th',
      badge.id,
      post({}, await headersFor(ORG_WALLET)),
      session.config,
      CONFIG,
    )
    await expectStatus(response, 409)
  })

  it('refuses when minting is not configured', async () => {
    const badge = await issueToRecipient()
    const response = await handleGetBadgeMintTarget(
      db(),
      'superteam-th',
      badge.id,
      post({}, await headersFor(ORG_WALLET)),
      session.config,
      null,
    )
    const body = await expectStatus<ApiErrorBody>(response, 503)
    expect(body.error.code).toBe('MINT_UNAVAILABLE')
  })
})

describe('POST badge mint', () => {
  it('records an asset the chain shows is owned by the recipient', async () => {
    const badge = await issueToRecipient()
    const response = await mint(badge, ORG_WALLET)
    const recorded = await expectStatus<Badge>(response, 201)

    expect(recorded.mintAddress).toBe(ASSET)
    expect(recorded.mintSignature).toBe(SIGNATURE)
    expect(recorded.mintedAt).not.toBeNull()
    expect((await findBadgeById(db(), badge.id))?.mintAddress).toBe(ASSET)
  })

  it('refuses an asset owned by the org instead of the recipient', async () => {
    const badge = await issueToRecipient()
    const response = await mint(
      badge,
      ORG_WALLET,
      dasOk(badge.id, { ownership: { owner: ORG_WALLET } }),
    )
    const body = await expectStatus<ApiErrorBody>(response, 422)
    expect(body.error.code).toBe('MINT_UNVERIFIED')
    expect((await findBadgeById(db(), badge.id))?.mintAddress).toBeNull()
  })

  it('refuses a transferable asset', async () => {
    const badge = await issueToRecipient()
    const response = await mint(
      badge,
      ORG_WALLET,
      dasOk(badge.id, {
        plugins: { permanent_freeze_delegate: { data: { frozen: false } } },
      }),
    )
    await expectStatus(response, 422)
    expect((await findBadgeById(db(), badge.id))?.mintAddress).toBeNull()
  })

  it('refuses a burned asset', async () => {
    const badge = await issueToRecipient()
    await expectStatus(await mint(badge, ORG_WALLET, dasOk(badge.id, { burnt: true })), 422)
  })

  it('refuses an asset whose metadata names another badge', async () => {
    const badge = await issueToRecipient()
    const response = await mint(
      badge,
      ORG_WALLET,
      dasOk(badge.id, {
        content: { json_uri: 'https://giftro.fun/api/metadata/badge/some-other-badge.json' },
      }),
    )
    const body = await expectStatus<ApiErrorBody>(response, 422)
    expect(body.error.code).toBe('MINT_UNVERIFIED')
  })

  it('asks for a retry while the indexer catches up', async () => {
    const badge = await issueToRecipient()
    await expectStatus(await mint(badge, ORG_WALLET, { result: null }), 409)
  })

  it('refuses a wallet that cannot issue for the org', async () => {
    const badge = await issueToRecipient()
    await expectStatus(await mint(badge, STRANGER_WALLET), 403)
  })

  it('refuses an unauthenticated caller', async () => {
    const badge = await issueToRecipient()
    const response = await handlePostBadgeMint(
      db(),
      'superteam-th',
      badge.id,
      post({ asset: ASSET, signature: SIGNATURE }),
      session.config,
      CONFIG,
      stubRpc(dasOk(badge.id)),
    )
    await expectStatus(response, 401)
  })

  it('treats a repeat POST as success, not as an error', async () => {
    const badge = await issueToRecipient()
    await mint(badge, ORG_WALLET)
    // The retry a flaky network produces. The mint happened; a 409 would send
    // the org hunting for a problem that is not there.
    const second = await expectStatus<Badge>(await mint(badge, ORG_WALLET), 200)
    expect(second.mintAddress).toBe(ASSET)
  })

  it('refuses a revoked badge', async () => {
    const badge = await issueToRecipient()
    await handleRevokeBadge(db(), badge.id, post({}, await headersFor(ORG_WALLET)), session.config)
    await expectStatus(await mint(badge, ORG_WALLET), 409)
  })
})

describe('badge disputes', () => {
  const openAppeal = async (badge: Badge, wallet: string, reason = 'Not meant for me.') =>
    handleOpenBadgeDispute(
      db(),
      badge.id,
      post({ reason }, await headersFor(wallet)),
      session.config,
    )

  it('lets the recipient open an appeal', async () => {
    const badge = await issueToRecipient()
    const appealed = await expectStatus<Badge>(await openAppeal(badge, RECIPIENT_WALLET), 201)
    expect(appealed.disputeStatus).toBe('OPEN')
    expect(appealed.disputeReason).toBe('Not meant for me.')
  })

  it('refuses a stranger', async () => {
    const badge = await issueToRecipient()
    await expectStatus(await openAppeal(badge, STRANGER_WALLET), 403)
  })

  it('refuses the issuing org, which is not the recipient', async () => {
    const badge = await issueToRecipient()
    await expectStatus(await openAppeal(badge, ORG_WALLET), 403)
  })

  it('refuses a second appeal while one is open', async () => {
    const badge = await issueToRecipient()
    await expectStatus(await openAppeal(badge, RECIPIENT_WALLET), 201)
    await expectStatus(await openAppeal(badge, RECIPIENT_WALLET), 409)
  })

  it('requires a reason', async () => {
    const badge = await issueToRecipient()
    const response = await handleOpenBadgeDispute(
      db(),
      badge.id,
      post({ reason: '  ' }, await headersFor(RECIPIENT_WALLET)),
      session.config,
    )
    await expectStatus(response, 422)
  })

  it('lets an admin clear an open dispute and records who decided', async () => {
    const badge = await issueToRecipient()
    await expectStatus(await openAppeal(badge, RECIPIENT_WALLET), 201)

    const cleared = await expectStatus<Badge>(
      await handleAdminDecideBadgeDispute(
        db(),
        badge.id,
        post({ decision: 'CLEAR', resolution: 'Checked with the issuer.' }),
        'admin@giftro.fun',
      ),
      200,
    )
    expect(cleared.disputeStatus).toBe('CLEARED')
    expect(cleared.disputeResolvedBy).toBe('admin@giftro.fun')
    expect(cleared.disputeResolution).toBe('Checked with the issuer.')
  })

  it('lets an admin mark a badge disputed with nobody appealing first', async () => {
    const badge = await issueToRecipient()
    const flagged = await expectStatus<Badge>(
      await handleAdminDecideBadgeDispute(
        db(),
        badge.id,
        post({ decision: 'MARK_DISPUTED', reason: 'Looks fabricated.' }),
        'admin@giftro.fun',
      ),
      200,
    )
    expect(flagged.disputeStatus).toBe('OPEN')
    expect(flagged.disputeReason).toBe('Looks fabricated.')
  })

  it('refuses to clear one that is not open', async () => {
    const badge = await issueToRecipient()
    await expectStatus(
      await handleAdminDecideBadgeDispute(db(), badge.id, post({ decision: 'CLEAR' }), 'dev'),
      409,
    )
  })

  it('lists open disputes for the admin queue', async () => {
    const appealed = await issueToRecipient()
    const untouched = await issueToRecipient()
    await expectStatus(await openAppeal(appealed, RECIPIENT_WALLET), 201)

    const response = await handleListBadgeDisputes(
      db(),
      new URL('https://giftro.fun/api/admin/badge-disputes?status=OPEN'),
    )
    const body = await expectStatus<{ disputes: { id: string }[] }>(response, 200)
    expect(body.disputes.map((row) => row.id)).toEqual([appealed.id])
    expect(body.disputes.map((row) => row.id)).not.toContain(untouched.id)
  })

  it('rejects an unknown status filter', async () => {
    const response = await handleListBadgeDisputes(
      db(),
      new URL('https://giftro.fun/api/admin/badge-disputes?status=BOGUS'),
    )
    await expectStatus(response, 422)
  })
})

describe('badge mint conversion events (F-097)', () => {
  const stages = async () => {
    const { results } = await db()
      .prepare('SELECT stage, COUNT(*) AS n FROM mint_event GROUP BY stage')
      .all<{ stage: string; n: number }>()
    return Object.fromEntries(results.map((row) => [row.stage, row.n]))
  }

  // The asset address is the dedupe key and every test reuses ASSET, so rows
  // from an earlier test would silently swallow this one's events.
  beforeEach(async () => {
    await db().prepare('DELETE FROM mint_event').run()
  })

  it('records quote, signed, verified and success for one badge mint', async () => {
    const badge = await issueToRecipient()

    await expectStatus(
      await handleGetBadgeMintTarget(
        db(),
        'superteam-th',
        badge.id,
        post({}, await headersFor(ORG_WALLET)),
        session.config,
        CONFIG,
      ),
      200,
    )
    await mint(badge, ORG_WALLET)

    expect(await stages()).toEqual({ QUOTE: 1, SIGNED: 1, VERIFIED: 1, SUCCESS: 1 })
  })

  it('records a verification failure with its fixed reason', async () => {
    const badge = await issueToRecipient()
    await mint(badge, ORG_WALLET, dasOk(badge.id, { ownership: { owner: ORG_WALLET } }))

    expect(await stages()).toEqual({ SIGNED: 1, FAILURE: 1 })
    const row = await db()
      .prepare("SELECT reason, profile_id FROM mint_event WHERE stage = 'FAILURE'")
      .first<{ reason: string; profile_id: string }>()
    expect(row?.reason).toBe('WRONG_OWNER')
    // The org that paid, never the recipient wallet and never an address.
    expect(row?.profile_id).toBeTruthy()
  })

  it('does not double-count a replay of the same POST', async () => {
    const badge = await issueToRecipient()
    await mint(badge, ORG_WALLET)
    // The second POST returns the already-minted badge before any chain work.
    await mint(badge, ORG_WALLET)

    expect(await stages()).toEqual({ SIGNED: 1, VERIFIED: 1, SUCCESS: 1 })
  })

  it('records nothing for an unauthenticated attempt', async () => {
    const badge = await issueToRecipient()
    const response = await handlePostBadgeMint(
      db(),
      'superteam-th',
      badge.id,
      post({ asset: ASSET, signature: SIGNATURE }),
      session.config,
      CONFIG,
      stubRpc(dasOk(badge.id)),
    )
    await expectStatus(response, 401)

    expect(await stages()).toEqual({})
  })
})
