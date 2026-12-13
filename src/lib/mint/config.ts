/**
 * Where minting points: which cluster, which RPC, who receives donations.
 *
 * This is read on the server only, and the browser is *told* the parts it needs
 * (see `publicMintConfig`) as part of the quote it already has to ask for.
 * There is no `PUBLIC_*` build-time twin. Two copies of "which cluster are we
 * on" is exactly the pair that drifts, and the failure it produces is a user
 * minting on devnet while the page says mainnet.
 *
 * The treasury address is *not* a secret — it is a destination, and publishing
 * it is how anyone donates at all. What matters is that the server knows it
 * independently, so a tampered client cannot redirect a donation and still have
 * the mint recorded against a profile.
 *
 * Two RPC URLs, because they are used by different parties for different jobs:
 * `rpcUrl` is ours, may carry a provider key, and is what answers DAS queries
 * server-side; `publicRpcUrl` is handed to browsers to send transactions
 * through, and so must be safe to publish. When it is unset the cluster's own
 * endpoint is used, which is rate-limited but correct.
 *
 * Like the admin gate, this **fails closed**: unset config means minting is
 * switched off and says so, rather than defaulting to some cluster nobody
 * chose.
 */

import type { PriceKeys } from './price'

export type Cluster = 'devnet' | 'mainnet-beta'

export type MintServerConfig = {
  cluster: Cluster
  /** RPC endpoint that answers DAS methods (`getAsset`). Ours; may carry a key. */
  rpcUrl: string
  /** RPC endpoint browsers send transactions through. Safe to publish. */
  publicRpcUrl: string
  /** Base58 address that receives donations. */
  treasury: string
  /**
   * Credentials for the SOL/USD sources the quote is priced from. Unlike the
   * rest of this config they are **not** fail-closed: an unkeyed deployment
   * falls back to CoinGecko's rate-limited anonymous tier, which is degraded
   * but still a real price. See `price.ts`.
   */
  priceKeys: PriceKeys
  /**
   * The Core collection minted sheets belong to.
   *
   * **Leave this unset for now.** The verifier honours it, but nothing puts an
   * asset *into* a collection yet: `createV2` types the creation authority as a
   * Signer, and minting into a collection requires that signer to be the
   * collection's update authority — a server-held hot keypair co-signing every
   * mint, which is the custody this flow deliberately does not take. Setting it
   * today would fail-closed on every honest mint, because none of them are in
   * any collection.
   *
   * It stays in the config because the verification half is the half that must
   * exist before the minting half, not after.
   */
  collection: string | null
}

export type MintServerEnv = {
  SOLANA_CLUSTER?: string
  SOLANA_RPC_URL?: string
  SOLANA_PUBLIC_RPC_URL?: string
  GIFTRO_TREASURY?: string
  GIFTRO_COLLECTION?: string
  PYTH_API_KEY?: string
  COINGECKO_API_KEY?: string
}

/** The cluster's own endpoint — always correct, aggressively rate-limited. */
const DEFAULT_RPC: Record<Cluster, string> = {
  devnet: 'https://api.devnet.solana.com',
  'mainnet-beta': 'https://api.mainnet-beta.solana.com',
}

/** Base58, 32 bytes — 43 or 44 characters in practice. Cheap shape check, not a curve check. */
const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

/**
 * The System Program, and so also the all-zero address people reach for as a
 * burn hole. It is rejected as a treasury for a harder reason than "donations
 * would be destroyed": the runtime **demotes any account invoked as a program
 * to read-only**, and every mint invokes the System Program. A donation to it
 * therefore cannot even simulate — `instruction changed the balance of a
 * read-only account` — so it breaks minting outright rather than quietly
 * losing money.
 */
const SYSTEM_PROGRAM = '11111111111111111111111111111111'

export function isLikelyAddress(value: string): boolean {
  return BASE58_ADDRESS.test(value)
}

/**
 * Where a profile's asset metadata lives, in one place because two parties have
 * to agree on it without ever talking: the browser bakes this path into the
 * asset permanently at creation, and the server matches on it afterwards to
 * find that asset again from the chain alone. They are different files running
 * at different times, and an asset whose URI does not match is an asset the
 * server cannot reconcile — so this must never be spelled out twice.
 *
 * Keyed by profile id, not handle: the URI is immutable and org approval
 * renames incumbents, so a handle-keyed path would orphan assets.
 */
export function metadataPath(profileId: string): string {
  return `/api/metadata/${profileId}.json`
}

/**
 * The badge equivalent, and keyed the same way: by badge id, never by the
 * template name or the recipient handle. The URI is baked into the asset at
 * creation and Core cannot change it afterwards, so anything that can be
 * renamed or reissued must not appear in it.
 *
 * One segment deeper than the profile path on purpose -- a profile id and a
 * badge id are both opaque strings, and sharing `[id].json.ts` would make the
 * handler guess which table to read.
 */
export function badgeMetadataPath(badgeId: string): string {
  return `/api/metadata/badge/${badgeId}.json`
}

function toCluster(raw: string | undefined): Cluster | null {
  return raw === 'devnet' || raw === 'mainnet-beta' ? raw : null
}

/**
 * `null` when minting is not configured for this deployment. Callers turn that
 * into a 503 rather than a 500 — it is a deployment state, not a bug.
 */
export function mintConfigFromEnv(env: MintServerEnv): MintServerConfig | null {
  const cluster = toCluster(env.SOLANA_CLUSTER)
  const rpcUrl = env.SOLANA_RPC_URL?.trim() ?? ''
  const publicRpcUrl = env.SOLANA_PUBLIC_RPC_URL?.trim() ?? ''
  const treasury = env.GIFTRO_TREASURY?.trim() ?? ''
  const collection = env.GIFTRO_COLLECTION?.trim() ?? ''

  if (!cluster || !isLikelyAddress(treasury) || treasury === SYSTEM_PROGRAM) return null
  // An RPC URL that is not https is a downgrade we should not make quietly.
  if (!rpcUrl.startsWith('https://')) return null
  if (publicRpcUrl && !publicRpcUrl.startsWith('https://')) return null

  return {
    cluster,
    rpcUrl,
    publicRpcUrl: publicRpcUrl || DEFAULT_RPC[cluster],
    treasury,
    collection: isLikelyAddress(collection) ? collection : null,
    priceKeys: {
      pyth: env.PYTH_API_KEY?.trim() || undefined,
      coingecko: env.COINGECKO_API_KEY?.trim() || undefined,
    },
  }
}

/**
 * The subset of the config a browser is allowed to see, and needs to build a
 * transaction. `rpcUrl` is conspicuously absent — that one is ours.
 */
export type PublicMintConfig = {
  cluster: Cluster
  rpcUrl: string
  treasury: string
  collection: string | null
}

export function publicMintConfig(config: MintServerConfig): PublicMintConfig {
  return {
    cluster: config.cluster,
    rpcUrl: config.publicRpcUrl,
    treasury: config.treasury,
    collection: config.collection,
  }
}
