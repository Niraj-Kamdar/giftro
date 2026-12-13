/**
 * The mint verifier, which is the only thing standing between "the client said
 * it minted" and a row that says a profile is minted.
 *
 * Each negative case here is an actual way to lie to the endpoint: naming
 * somebody else's asset, naming a transferable one, naming one that is already
 * burned, or naming one minted outside our collection.
 */

import { describe, expect, it } from 'vitest'
import { findProfileAsset, verifyMintedAsset } from '../../src/lib/mint/das'

const RPC = 'https://rpc.example.com'
const ASSET = 'AssetPubkey1111111111111111111111111111111'
const OWNER = 'OwnerPubkey1111111111111111111111111111111'
const COLLECTION = 'CollPubkey11111111111111111111111111111111'

const INPUT = {
  rpcUrl: RPC,
  assetId: ASSET,
  expectedOwner: OWNER,
  expectedCollection: COLLECTION,
}

/** A DAS `getAsset` result for a correctly minted soulbound sheet. */
function dasAsset(overrides: Record<string, unknown> = {}) {
  return {
    result: {
      id: ASSET,
      burnt: false,
      ownership: { owner: OWNER },
      grouping: [{ group_key: 'collection', group_value: COLLECTION }],
      plugins: {
        permanent_freeze_delegate: {
          data: { frozen: true },
          authority: { type: 'None' },
        },
      },
      ...overrides,
    },
  }
}

function stubRpc(payload: unknown, ok = true): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(payload), { status: ok ? 200 : 500 })) as unknown as typeof fetch
}

describe('verifyMintedAsset', () => {
  it('accepts a soulbound asset owned by the caller in our collection', async () => {
    expect(await verifyMintedAsset(INPUT, stubRpc(dasAsset()))).toEqual({ ok: true })
  })

  it('accepts the camelCase plugin key some indexers return', async () => {
    const payload = dasAsset({
      plugins: { permanentFreezeDelegate: { data: { frozen: true } } },
    })
    expect(await verifyMintedAsset(INPUT, stubRpc(payload))).toEqual({ ok: true })
  })

  it('rejects an asset owned by somebody else', async () => {
    const payload = dasAsset({ ownership: { owner: 'SomeoneElse111111111111111111111111111111' } })
    expect(await verifyMintedAsset(INPUT, stubRpc(payload))).toEqual({
      ok: false,
      reason: 'WRONG_OWNER',
    })
  })

  it('rejects a transferable asset dressed up as a mint', async () => {
    // The whole offer is a soulbound sheet. An unfrozen asset is not it.
    const payload = dasAsset({
      plugins: { permanent_freeze_delegate: { data: { frozen: false } } },
    })
    expect(await verifyMintedAsset(INPUT, stubRpc(payload))).toEqual({
      ok: false,
      reason: 'NOT_SOULBOUND',
    })
  })

  it('rejects an asset with no freeze plugin at all', async () => {
    expect(await verifyMintedAsset(INPUT, stubRpc(dasAsset({ plugins: {} })))).toEqual({
      ok: false,
      reason: 'NOT_SOULBOUND',
    })
  })

  it('rejects a frozen asset whose freeze authority can still thaw it', async () => {
    // Frozen with a live authority is a loan, not a soulbound token.
    const payload = dasAsset({
      plugins: {
        permanent_freeze_delegate: {
          data: { frozen: true },
          authority: { type: 'UpdateAuthority' },
        },
      },
    })
    expect(await verifyMintedAsset(INPUT, stubRpc(payload))).toEqual({
      ok: false,
      reason: 'NOT_SOULBOUND',
    })
  })

  it('rejects an asset minted outside our collection', async () => {
    const payload = dasAsset({
      grouping: [{ group_key: 'collection', group_value: 'OtherColl11111111111111111111111111111111' }],
    })
    expect(await verifyMintedAsset(INPUT, stubRpc(payload))).toEqual({
      ok: false,
      reason: 'WRONG_COLLECTION',
    })
  })

  it('skips the collection check when none is configured', async () => {
    const payload = dasAsset({ grouping: [] })
    const result = await verifyMintedAsset(
      { ...INPUT, expectedCollection: null },
      stubRpc(payload),
    )
    expect(result).toEqual({ ok: true })
  })

  it('accepts an asset whose permanent metadata path names the record', async () => {
    const path = '/api/metadata/badge/03711dc6-8eeb-466c-8f3f-6a298d9f6358.json'
    const payload = dasAsset({ content: { json_uri: `https://giftro.fun${path}` } })
    const result = await verifyMintedAsset(
      { ...INPUT, expectedMetadataPath: path },
      stubRpc(payload),
    )
    expect(result).toEqual({ ok: true })
  })

  it('rejects an asset minted for a different record', async () => {
    // The org controls the badge row and the transaction, so ownership alone
    // would let badge A point at badge B's asset. The URI is the link that
    // cannot be rewritten after creation.
    const payload = dasAsset({
      content: { json_uri: 'https://giftro.fun/api/metadata/badge/another-badge.json' },
    })
    const result = await verifyMintedAsset(
      { ...INPUT, expectedMetadataPath: '/api/metadata/badge/this-badge.json' },
      stubRpc(payload),
    )
    expect(result).toEqual({ ok: false, reason: 'WRONG_METADATA' })
  })

  it('rejects an asset with no metadata URI when one is expected', async () => {
    const result = await verifyMintedAsset(
      { ...INPUT, expectedMetadataPath: '/api/metadata/badge/this-badge.json' },
      stubRpc(dasAsset({ content: {} })),
    )
    expect(result).toEqual({ ok: false, reason: 'WRONG_METADATA' })
  })

  it('rejects a burned asset', async () => {
    expect(await verifyMintedAsset(INPUT, stubRpc(dasAsset({ burnt: true })))).toEqual({
      ok: false,
      reason: 'BURNED',
    })
  })

  it('reports an unknown asset as not found, so the caller can retry indexer lag', async () => {
    expect(await verifyMintedAsset(INPUT, stubRpc({ result: null }))).toEqual({
      ok: false,
      reason: 'NOT_FOUND',
    })
    const rpcError = { error: { code: -32000, message: 'Asset not found' } }
    expect(await verifyMintedAsset(INPUT, stubRpc(rpcError))).toEqual({
      ok: false,
      reason: 'NOT_FOUND',
    })
  })

  it('distinguishes a broken RPC from a negative answer', async () => {
    expect(await verifyMintedAsset(INPUT, stubRpc({}, false))).toEqual({
      ok: false,
      reason: 'RPC_UNAVAILABLE',
    })

    const throwing = (async () => {
      throw new Error('connection reset')
    }) as unknown as typeof fetch
    expect(await verifyMintedAsset(INPUT, throwing)).toEqual({
      ok: false,
      reason: 'RPC_UNAVAILABLE',
    })
  })

  it('asks the configured RPC for the asset it was given', async () => {
    let seenUrl = ''
    let seenBody: Record<string, unknown> = {}
    const spy = (async (url: string, init: RequestInit) => {
      seenUrl = url
      seenBody = JSON.parse(init.body as string)
      return new Response(JSON.stringify(dasAsset()), { status: 200 })
    }) as unknown as typeof fetch

    await verifyMintedAsset(INPUT, spy)
    expect(seenUrl).toBe(RPC)
    expect(seenBody.method).toBe('getAsset')
    expect(seenBody.params).toEqual({ id: ASSET })
  })
})

/**
 * Finding a mint with nothing but the profile's owner and its id — the path
 * that makes a confirmed mint independent of whether any client ever reported
 * it. Each case here is one where being wrong either loses somebody's paid mint
 * or attributes an unrelated asset to their profile.
 */
describe('findProfileAsset', () => {
  const PATH = '/api/metadata/03711dc6-8eeb-466c-8f3f-6a298d9f6358.json'
  const SIGNATURE = 'Sig1111111111111111111111111111111111111111111111111111111111111111'

  const FIND = {
    rpcUrl: RPC,
    owner: OWNER,
    metadataPath: PATH,
    expectedCollection: null,
  }

  function ownedAsset(overrides: Record<string, unknown> = {}) {
    return {
      id: ASSET,
      burnt: false,
      content: { json_uri: `https://giftro.dev${PATH}` },
      ownership: { owner: OWNER },
      grouping: [],
      plugins: { permanent_freeze_delegate: { data: { frozen: true } } },
      ...overrides,
    }
  }

  /** `getAssetsByOwner` then `getSignaturesForAddress`, in that order. */
  function stubWallet(items: unknown[], signatures: unknown[] = [{ signature: SIGNATURE }]) {
    return (async (_url: string, init: RequestInit) => {
      const { method } = JSON.parse(init.body as string)
      const result = method === 'getAssetsByOwner' ? { items } : signatures
      return new Response(JSON.stringify({ result }), { status: 200 })
    }) as unknown as typeof fetch
  }

  it('finds the asset a profile owner is holding', async () => {
    expect(await findProfileAsset(FIND, stubWallet([ownedAsset()]))).toEqual({
      ok: true,
      asset: ASSET,
      signature: SIGNATURE,
    })
  })

  it('matches on the metadata path, ignoring which origin minted it', async () => {
    // A mint made against localhost or a preview deployment is still that
    // profile's mint — the URI is permanent and the origin is an accident of
    // where the browser happened to be.
    const local = ownedAsset({ content: { json_uri: `http://localhost:4321${PATH}` } })
    expect(await findProfileAsset(FIND, stubWallet([local]))).toMatchObject({ ok: true })
  })

  it('ignores other assets in the same wallet', async () => {
    const other = ownedAsset({
      id: 'Unrelated11111111111111111111111111111111',
      content: { json_uri: 'https://giftro.dev/api/metadata/some-other-profile.json' },
    })
    expect(await findProfileAsset(FIND, stubWallet([other]))).toEqual({
      ok: false,
      reason: 'NOT_FOUND',
    })
  })

  it('ignores a burned or transferable asset even at the right path', async () => {
    const burned = ownedAsset({ burnt: true })
    expect(await findProfileAsset(FIND, stubWallet([burned]))).toMatchObject({ ok: false })

    const transferable = ownedAsset({ plugins: {} })
    expect(await findProfileAsset(FIND, stubWallet([transferable]))).toMatchObject({ ok: false })
  })

  it('honours a configured collection', async () => {
    const scoped = { ...FIND, expectedCollection: COLLECTION }
    expect(await findProfileAsset(scoped, stubWallet([ownedAsset()]))).toMatchObject({ ok: false })

    const grouped = ownedAsset({
      grouping: [{ group_key: 'collection', group_value: COLLECTION }],
    })
    expect(await findProfileAsset(scoped, stubWallet([grouped]))).toMatchObject({ ok: true })
  })

  it('reports a failed query as unavailable, never as "you have not minted"', async () => {
    // The difference matters: one is "ask again", the other would tell somebody
    // who paid that their mint does not exist.
    expect(await findProfileAsset(FIND, stubRpc({}, false))).toEqual({
      ok: false,
      reason: 'RPC_UNAVAILABLE',
    })
    expect(await findProfileAsset(FIND, stubRpc({ error: { message: 'nope' } }))).toEqual({
      ok: false,
      reason: 'RPC_UNAVAILABLE',
    })
  })

  it('still reports the asset when the signature lookup comes back empty', async () => {
    // The signature is a support breadcrumb, not proof — losing it must not
    // cost somebody the mint itself.
    expect(await findProfileAsset(FIND, stubWallet([ownedAsset()], []))).toEqual({
      ok: true,
      asset: ASSET,
      signature: null,
    })
  })

  it('takes the oldest signature, which is the creation', async () => {
    const signatures = [{ signature: 'Newer' }, { signature: SIGNATURE }]
    expect(await findProfileAsset(FIND, stubWallet([ownedAsset()], signatures))).toMatchObject({
      signature: SIGNATURE,
    })
  })
})
