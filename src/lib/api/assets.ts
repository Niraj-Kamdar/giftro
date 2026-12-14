/**
 * F-094: what this wallet actually holds on Solana.
 *
 * The owner is the verified session address and nothing else. There is no
 * query parameter, body field or header this handler reads for it -- the only
 * input is the cookie -- so a caller cannot ask about somebody else's wallet
 * even by accident.
 *
 * It degrades rather than fails. Minting being unconfigured, or the RPC not
 * answering DAS, is not an error the person can act on: their sheet and badges
 * live in Giftro's own records either way. So both come back as a 200 with
 * `available: false` and a reason the UI can say out loud, never as one of the
 * three false states ("you own nothing") that would be a lie.
 */

import type { SessionConfig } from '../auth/session'
import { verifyRequestSession } from '../auth/session'
import type { MintServerConfig } from '../mint/config'
import { listAssetsByOwner } from '../mint/das'
import { apiError, json } from './http'

export type OwnedAssetKind = 'PROFILE' | 'BADGE' | 'OTHER'

export type OwnedAsset = {
  /** The Core asset address. */
  id: string
  kind: OwnedAssetKind
  name: string
  /** The profile or badge handle this asset belongs to, when it is ours. */
  handle: string | null
  /** Where to read more: the sheet, the badge page, or the explorer. */
  href: string
}

export type OwnedAssetsUnavailableReason = 'MINT_UNAVAILABLE' | 'DAS_UNAVAILABLE'

export type OwnedAssetsView =
  | {
      available: true
      owner: string
      cluster: string
      /** Everything DAS returned, after classification. */
      total: number
      /** The capped list actually sent. */
      assets: OwnedAsset[]
    }
  | {
      available: false
      owner: string
      reason: OwnedAssetsUnavailableReason
      assets: []
    }

/**
 * Enough to see what you hold without turning the page into a wallet indexer.
 * The count is reported, so a truncated list says so.
 */
export const MAX_OWNED_ASSETS = 60

type KnownAssetRow = {
  kind: 'PROFILE' | 'BADGE'
  record_id: string
  handle: string | null
  name: string
  asset: string
}

/**
 * Giftro's own records for anything this wallet controls, keyed by asset.
 * Used only to *label* what DAS returned -- never to decide ownership, which is
 * the chain's answer alone.
 */
async function knownAssets(db: D1Database, owner: string): Promise<KnownAssetRow[]> {
  const { results } = await db
    .prepare(
      `SELECT 'PROFILE' AS kind, p.id AS record_id, p.handle AS handle,
              p.display_name AS name, p.mint_asset AS asset
         FROM profile p
        WHERE p.mint_asset IS NOT NULL
          AND (
            p.owner_id = ?
            OR p.id IN (SELECT l.profile_id FROM linked_wallet l WHERE l.address = ?)
          )
       UNION ALL
       SELECT 'BADGE', b.id, rp.handle, t.name, b.mint_address
         FROM badge b
         JOIN badge_template t ON t.id = b.template_id
    LEFT JOIN profile rp ON rp.id = b.recipient_profile_id
        WHERE b.mint_address IS NOT NULL
          AND (
            b.recipient_wallet = ?
            OR b.recipient_profile_id IN (
              SELECT p.id FROM profile p WHERE p.owner_id = ?
              UNION
              SELECT l.profile_id FROM linked_wallet l WHERE l.address = ?
            )
          )`,
    )
    .bind(owner, owner, owner, owner, owner)
    .all<KnownAssetRow>()

  return results
}

const short = (value: string): string =>
  value.length > 10 ? `${value.slice(0, 4)}…${value.slice(-4)}` : value

function explorerHref(cluster: string, id: string): string {
  const suffix = cluster === 'mainnet-beta' ? '' : `?cluster=${encodeURIComponent(cluster)}`
  return `https://explorer.solana.com/address/${encodeURIComponent(id)}${suffix}`
}

const KIND_ORDER: Record<OwnedAssetKind, number> = { PROFILE: 0, BADGE: 1, OTHER: 2 }

/** `GET /api/account/assets` -- the wallet in the cookie, never one in the URL. */
export async function handleListOwnedAssets(
  db: D1Database,
  request: Request,
  config: SessionConfig,
  mintConfig: MintServerConfig | null,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const session = await verifyRequestSession(request, config)
  if (!session) {
    return apiError(401, 'UNAUTHORIZED', 'Sign in with your wallet to see what it owns.')
  }

  const owner = session.address

  if (!mintConfig) {
    return json({
      available: false,
      owner,
      reason: 'MINT_UNAVAILABLE',
      assets: [],
    } satisfies OwnedAssetsView)
  }

  const [known, held] = await Promise.all([
    knownAssets(db, owner),
    listAssetsByOwner({ rpcUrl: mintConfig.rpcUrl, owner }, fetchImpl),
  ])

  if (!held.ok) {
    return json({
      available: false,
      owner,
      reason: 'DAS_UNAVAILABLE',
      assets: [],
    } satisfies OwnedAssetsView)
  }

  const byAsset = new Map(known.map((row) => [row.asset, row]))

  const assets: OwnedAsset[] = held.assets.map((asset) => {
    const row = byAsset.get(asset.id)

    if (row?.kind === 'PROFILE' && row.handle) {
      return {
        id: asset.id,
        kind: 'PROFILE',
        name: row.name,
        handle: row.handle,
        href: `/${row.handle}`,
      }
    }

    if (row?.kind === 'BADGE') {
      return {
        id: asset.id,
        kind: 'BADGE',
        name: row.name,
        handle: row.handle,
        href: `/badge/${row.record_id}`,
      }
    }

    return {
      id: asset.id,
      kind: 'OTHER',
      name: asset.name ?? short(asset.id),
      handle: null,
      href: explorerHref(mintConfig.cluster, asset.id),
    }
  })

  // Ours first, then whatever else the wallet holds. Stable within a kind.
  assets.sort(
    (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.name.localeCompare(b.name),
  )

  return json({
    available: true,
    owner,
    cluster: mintConfig.cluster,
    total: assets.length,
    assets: assets.slice(0, MAX_OWNED_ASSETS),
  } satisfies OwnedAssetsView)
}
