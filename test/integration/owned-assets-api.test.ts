/**
 * F-094 against real D1, with the RPC stubbed.
 *
 * The two properties worth pinning are the ones a client cannot be trusted
 * with: the owner asked of DAS is always the session wallet (whatever the URL
 * says), and a DAS failure is reported as unavailable rather than as an empty
 * wallet. Classification is checked too, because a minted profile that renders
 * as an anonymous asset is the whole feature not working.
 */

import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { handleListOwnedAssets, type OwnedAssetsView } from '../../src/lib/api/assets'
import {
  insertBadgeTemplate,
  issueBadge,
  recordBadgeMint,
} from '../../src/lib/db/badge'
import { insertProfile, recordProfileMint, type Profile } from '../../src/lib/db/profile'
import type { MintServerConfig } from '../../src/lib/mint/config'
import { expectStatus, truncate } from '../helpers/api'
import { authHeaders, createSessionFixture } from '../helpers/session'

const db = () => env.DB

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const OTHER_WALLET = 'H8UekPGwePSmQ3ttuYGPU1szyFfjZR4N53WYubBmABct'
const ORG_WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'

const PROFILE_ASSET = 'DGNAqCCHypUq5kQhRhxXpUj5pxxSpAqiXhbcWQCyaS1v'
const BADGE_ASSET = 'BFHnVCTLpJK5NEQV6Yy4KTAqrpCbmVJPqVh1Qh6HzUqW'
const OTHER_PROFILE_ASSET = 'CoLLXK5YQyJv1s2GkmvNH9dCVKn5FZgnUqx9tYAXPvJm'
const STRANGER_ASSET = 'UnRELATEDasset111111111111111111111111111111'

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

beforeEach(async () => {
  await truncate(db())
})

async function seedProfile(handle: string, ownerId: string): Promise<Profile> {
  const result = await insertProfile(
    db(),
    { handle, kind: 'USER', displayName: handle.toUpperCase(), joinedOn: '2026-01-01' },
    ownerId,
  )
  if (!result.ok) throw new Error(`could not seed ${handle}`)
  return result.profile
}

/** A minted profile, a minted badge, and one asset DAS knows but we do not. */
async function seedHoldings(): Promise<Profile> {
  const alice = await seedProfile('alice', WALLET)

  await recordProfileMint(db(), alice.id, {
    asset: PROFILE_ASSET,
    signature: SIGNATURE,
    donationLamports: null,
    donationCents: null,
  })

  const org = await seedProfile('org', ORG_WALLET)
  const template = await insertBadgeTemplate(db(), org.id, {
    kind: 'MEMBERSHIP',
    name: 'CORE CONTRIBUTOR',
    description: null,
  })
  if (!template.ok) throw new Error('could not seed template')

  const issued = await issueBadge(db(), {
    templateId: template.template.id,
    issuerProfileId: org.id,
    recipientProfileId: alice.id,
    recipientWallet: WALLET,
    status: 'CLAIMED',
    claimCode: null,
    note: null,
  })
  if (!issued.ok) throw new Error('could not seed badge')

  await recordBadgeMint(db(), issued.badge.id, { asset: BADGE_ASSET, signature: SIGNATURE })

  return alice
}

/** `getAssetsByOwner` per owner, recording who was actually asked. */
function stubDas(itemsByOwner: Record<string, unknown[]>, seen: string[] = []): typeof fetch {
  return (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string) as {
      method: string
      params: { ownerAddress: string }
    }
    seen.push(body.params.ownerAddress)
    return new Response(
      JSON.stringify({ result: { items: itemsByOwner[body.params.ownerAddress] ?? [] } }),
      { status: 200 },
    )
  }) as unknown as typeof fetch
}

const asset = (id: string, name?: string) => ({
  id,
  burnt: false,
  content: name ? { metadata: { name } } : {},
})

const request = async (wallet: string, url = 'https://giftro.fun/api/account/assets') =>
  new Request(url, { headers: authHeaders(await session.walletToken(wallet)) })

describe('GET /api/account/assets', () => {
  it('asks DAS about the session wallet, never one in the URL', async () => {
    await seedHoldings()
    const seen: string[] = []

    const response = await handleListOwnedAssets(
      db(),
      await request(WALLET, `https://giftro.fun/api/account/assets?owner=${OTHER_WALLET}`),
      session.config,
      CONFIG,
      stubDas(
        {
          [WALLET]: [asset(PROFILE_ASSET), asset(BADGE_ASSET), asset(STRANGER_ASSET, 'AIRDROP')],
          [OTHER_WALLET]: [asset(OTHER_PROFILE_ASSET)],
        },
        seen,
      ),
    )

    const view = await expectStatus<OwnedAssetsView>(response, 200)
    expect(seen).toEqual([WALLET])

    if (!view.available) throw new Error('expected an available view')
    expect(view.owner).toBe(WALLET)
    expect(view.assets.map((entry) => entry.kind)).toEqual(['PROFILE', 'BADGE', 'OTHER'])
    expect(view.assets[0]).toMatchObject({ name: 'ALICE', handle: 'alice', href: '/alice' })
    expect(view.assets[1]).toMatchObject({ name: 'CORE CONTRIBUTOR', href: expect.stringMatching(/^\/badge\//) })
    expect(view.assets[2]).toMatchObject({ name: 'AIRDROP', kind: 'OTHER' })
  })

  it('scopes a second wallet to its own holdings', async () => {
    const bob = await seedProfile('bob', OTHER_WALLET)
    await recordProfileMint(db(), bob.id, {
      asset: OTHER_PROFILE_ASSET,
      signature: SIGNATURE,
      donationLamports: null,
      donationCents: null,
    })

    const seen: string[] = []
    const response = await handleListOwnedAssets(
      db(),
      await request(OTHER_WALLET),
      session.config,
      CONFIG,
      stubDas({ [OTHER_WALLET]: [asset(OTHER_PROFILE_ASSET)] }, seen),
    )

    const view = await expectStatus<OwnedAssetsView>(response, 200)
    expect(seen).toEqual([OTHER_WALLET])
    if (!view.available) throw new Error('expected an available view')
    expect(view.assets).toHaveLength(1)
    expect(view.assets[0]).toMatchObject({ kind: 'PROFILE', name: 'BOB', href: '/bob' })
  })

  it('reports a DAS failure as unavailable, not as an empty wallet', async () => {
    await seedHoldings()
    const broken = (async () =>
      new Response(JSON.stringify({ error: { message: 'method not found' } }), {
        status: 200,
      })) as unknown as typeof fetch

    const response = await handleListOwnedAssets(
      db(),
      await request(WALLET),
      session.config,
      CONFIG,
      broken,
    )

    const view = await expectStatus<OwnedAssetsView>(response, 200)
    expect(view).toMatchObject({ available: false, reason: 'DAS_UNAVAILABLE', assets: [] })
  })

  it('degrades when minting is not configured, without touching the RPC', async () => {
    const exploding = (async () => {
      throw new Error('the RPC should never be called')
    }) as unknown as typeof fetch

    const view = await expectStatus<OwnedAssetsView>(
      await handleListOwnedAssets(
        db(),
        await request(WALLET),
        session.config,
        null,
        exploding,
      ),
      200,
    )
    expect(view).toMatchObject({ available: false, reason: 'MINT_UNAVAILABLE' })
  })

  it('requires a session', async () => {
    const response = await handleListOwnedAssets(
      db(),
      new Request('https://giftro.fun/api/account/assets'),
      session.config,
      CONFIG,
      stubDas({}),
    )
    expect(response.status).toBe(401)
  })
})
