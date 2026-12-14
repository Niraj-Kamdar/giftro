/**
 * Reading mints off the chain, which is the only thing that actually knows.
 *
 * Two questions, and the second one is why this module is not just a validator:
 *
 * - `verifyMintedAsset` — "is asset X real, soulbound and owned by this wallet?"
 *   The fast path. The client says what it just minted and we check the claim,
 *   because a POST body is worth nothing on its own: anyone can name somebody
 *   else's asset, an asset that does not exist, or the same asset twice.
 *
 * - `findProfileAsset` — "does this profile have a mint at all?" Asked with
 *   nothing but the profile's own owner wallet and its id, so it is answerable
 *   when the client is gone, never came back, or never reported in the first
 *   place. **This is the authoritative one.** Once a mint confirms it is a fact
 *   about the chain, and whether our Worker survived long enough to hear about
 *   it must not change the answer.
 *
 * D1 is therefore a *cache* of what this module reads, not the record — see the
 * header of `migrations/0006_mint.sql`, which says the same thing about the
 * columns it adds.
 *
 * Deliberately reading the *indexed asset* rather than parsing transactions: a
 * transaction proves an event, the asset proves current state, and current
 * state is what the sheet renders. An asset created and then burned in the next
 * block should not count as minted, and only the second question notices.
 *
 * The cost is indexer lag — DAS may not see an asset for a second or two after
 * confirmation. `NOT_FOUND` is therefore its own outcome, distinct from a
 * negative answer, so callers retry rather than telling somebody their
 * successful mint failed.
 */

export type AssetVerification =
  | { ok: true }
  /** The indexer has not caught up, or the asset genuinely is not there. Retryable. */
  | { ok: false; reason: 'NOT_FOUND' }
  /** Someone else owns it — the claim is not this wallet's to make. */
  | { ok: false; reason: 'WRONG_OWNER' }
  /** Not one of ours: created outside the configured collection. */
  | { ok: false; reason: 'WRONG_COLLECTION' }
  /** Its permanent metadata URI does not name the record being claimed. */
  | { ok: false; reason: 'WRONG_METADATA' }
  /** Not soulbound. A transferable asset is not the thing we offered to mint. */
  | { ok: false; reason: 'NOT_SOULBOUND' }
  | { ok: false; reason: 'BURNED' }
  /** The RPC itself failed. Distinct from a negative answer. */
  | { ok: false; reason: 'RPC_UNAVAILABLE' }

type DasAsset = {
  id?: unknown
  burnt?: unknown
  content?: { json_uri?: unknown; metadata?: { name?: unknown } }
  ownership?: { owner?: unknown }
  grouping?: Array<{ group_key?: unknown; group_value?: unknown }>
  plugins?: Record<string, unknown>
}

/**
 * A transport failure and a JSON-RPC error body are different facts: the first
 * means "ask again later", the second means the node answered and the answer
 * was no. Collapsing them is how a temporary outage gets reported to somebody
 * as a mint that did not happen.
 */
type RpcOutcome<T> =
  | { ok: true; result: T }
  | { ok: false; kind: 'TRANSPORT' }
  | { ok: false; kind: 'RPC_ERROR' }

async function rpc<T>(
  rpcUrl: string,
  method: string,
  params: unknown,
  fetchImpl: typeof fetch,
): Promise<RpcOutcome<T>> {
  let payload: unknown
  try {
    const response = await fetchImpl(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: `giftro-${method}`, method, params }),
    })
    if (!response.ok) return { ok: false, kind: 'TRANSPORT' }
    payload = await response.json()
  } catch {
    return { ok: false, kind: 'TRANSPORT' }
  }

  const body = payload as { result?: T | null; error?: unknown }
  // DAS answers an unknown asset with a JSON-RPC error rather than a null
  // result, so both spellings of "not there" land here.
  if (body?.error || body?.result == null) return { ok: false, kind: 'RPC_ERROR' }
  return { ok: true, result: body.result }
}

export type VerifyMintedAssetInput = {
  rpcUrl: string
  assetId: string
  /** The wallet that must own it — the authenticated session address, never a body field. */
  expectedOwner: string
  /** When configured, the asset must be in this collection. */
  expectedCollection: string | null
  /**
   * When given, the asset's immutable metadata URI must end at this path.
   *
   * Optional because a profile mint's identity is "owned by this wallet", while
   * a badge mint's is "this badge, not another one the same org issued". The
   * org controls both ends of the claim, so ownership alone would let it point
   * badge A at badge B's asset -- and the URI is the one field the minter
   * cannot rewrite after creation.
   */
  expectedMetadataPath?: string
}

/**
 * `fetchImpl` is injected for the same reason it is in `price.ts`: every branch
 * below is a response shape, and none of them should need a network to test.
 */
export async function verifyMintedAsset(
  input: VerifyMintedAssetInput,
  fetchImpl: typeof fetch = fetch,
): Promise<AssetVerification> {
  const response = await rpc<DasAsset>(input.rpcUrl, 'getAsset', { id: input.assetId }, fetchImpl)

  if (!response.ok) {
    return { ok: false, reason: response.kind === 'TRANSPORT' ? 'RPC_UNAVAILABLE' : 'NOT_FOUND' }
  }

  const asset = response.result
  if (asset.burnt === true) return { ok: false, reason: 'BURNED' }

  if (asset.ownership?.owner !== input.expectedOwner) {
    return { ok: false, reason: 'WRONG_OWNER' }
  }

  if (!inCollection(asset, input.expectedCollection)) {
    return { ok: false, reason: 'WRONG_COLLECTION' }
  }

  if (
    input.expectedMetadataPath !== undefined &&
    metadataPathOf(asset) !== input.expectedMetadataPath
  ) {
    return { ok: false, reason: 'WRONG_METADATA' }
  }

  if (!isSoulbound(asset)) return { ok: false, reason: 'NOT_SOULBOUND' }

  return { ok: true }
}

export type AssetDiscovery =
  | { ok: true; asset: string; signature: string | null }
  /** The wallet holds no asset for this profile. A settled answer, not an error. */
  | { ok: false; reason: 'NOT_FOUND' }
  | { ok: false; reason: 'RPC_UNAVAILABLE' }

export type FindProfileAssetInput = {
  rpcUrl: string
  /** The wallet to search — the profile's own owner, never a body field. */
  owner: string
  /** `/api/metadata/<profileId>.json`, the path Core stored at creation. */
  metadataPath: string
  expectedCollection: string | null
}

/**
 * Finds a profile's mint knowing only who owns the profile and which profile it
 * is. No asset id, no signature, nothing the client has to have kept.
 *
 * The match is on the **metadata path**, because that is the one durable link
 * between an asset and a profile: `create` writes the URI permanently and Core
 * offers no way to change it, and the URI is keyed by profile id precisely so a
 * handle rename cannot break it. Origin is ignored on purpose — a mint made
 * against a preview deployment, or localhost, is still that profile's mint.
 *
 * It cannot be spoofed, and not because of anything clever: an impostor would
 * have to get a matching asset *into the profile owner's wallet*, and every
 * asset this looks at is permanently frozen, so it can never be sent anywhere.
 * The only party who can put one there is the owner, which is just them
 * minting. That is also why the collection check stays: when a collection does
 * exist, membership is the stronger signal and this still honours it.
 *
 * The donation is not recoverable here — the amount is in the transaction, not
 * the asset, and the *cents* figure only ever existed as the quote somebody was
 * shown. A reconciled mint therefore records what the chain knows and leaves
 * the donation columns null, rather than inventing a number.
 */
export async function findProfileAsset(
  input: FindProfileAssetInput,
  fetchImpl: typeof fetch = fetch,
): Promise<AssetDiscovery> {
  const page = await rpc<{ items?: DasAsset[] }>(
    input.rpcUrl,
    'getAssetsByOwner',
    { ownerAddress: input.owner, page: 1, limit: 1000 },
    fetchImpl,
  )

  // Unlike `getAsset`, an error here is a failed *query*, not a settled "no
  // such asset" — so it is never reported as "you have not minted".
  if (!page.ok) return { ok: false, reason: 'RPC_UNAVAILABLE' }

  const match = (page.result.items ?? []).find(
    (asset) =>
      typeof asset.id === 'string' &&
      asset.burnt !== true &&
      metadataPathOf(asset) === input.metadataPath &&
      inCollection(asset, input.expectedCollection) &&
      isSoulbound(asset),
  )

  if (!match) return { ok: false, reason: 'NOT_FOUND' }

  return {
    ok: true,
    asset: match.id as string,
    signature: await creationSignature(input.rpcUrl, match.id as string, fetchImpl),
  }
}

/**
 * The oldest signature touching the asset account, which for a permanently
 * frozen asset is its creation — nothing else can ever touch it.
 *
 * Best-effort: this fills in a support breadcrumb, so failing to get it is not
 * a reason to refuse a mint the chain plainly shows.
 */
async function creationSignature(
  rpcUrl: string,
  assetId: string,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const response = await rpc<Array<{ signature?: unknown }>>(
    rpcUrl,
    'getSignaturesForAddress',
    [assetId],
    fetchImpl,
  )
  if (!response.ok || !Array.isArray(response.result) || response.result.length === 0) return null

  // Newest first, so the creation is the last one.
  const oldest = response.result[response.result.length - 1]?.signature
  return typeof oldest === 'string' ? oldest : null
}

/** The URI's path only — see `findProfileAsset` on why the origin is ignored. */
function metadataPathOf(asset: DasAsset): string | null {
  const uri = asset.content?.json_uri
  if (typeof uri !== 'string') return null
  try {
    return new URL(uri).pathname
  } catch {
    return null
  }
}

/** Vacuously true when no collection is configured, which is the current state. */
function inCollection(asset: DasAsset, expected: string | null): boolean {
  if (!expected) return true
  return (asset.grouping ?? []).some(
    (group) => group?.group_key === 'collection' && group?.group_value === expected,
  )
}

/**
 * A Core asset is soulbound to us if it carries a `PermanentFreezeDelegate`
 * that is frozen — that is the plugin the mint attaches, and with its authority
 * set to `None` nobody can ever thaw it.
 *
 * Checked rather than assumed because the asset id in the request body is the
 * client's to choose. Without this, someone could mint a perfectly ordinary
 * transferable asset, point us at it, and have their sheet marked as minted —
 * getting the badge without the property the badge is about.
 *
 * Indexers disagree on the casing of plugin keys, so both spellings are
 * accepted; being wrong here would reject honest mints.
 */
function isSoulbound(asset: DasAsset): boolean {
  const plugins = asset.plugins
  if (!plugins || typeof plugins !== 'object') return false

  const freeze = (plugins as Record<string, unknown>)['permanent_freeze_delegate']
    ?? (plugins as Record<string, unknown>)['permanentFreezeDelegate']

  if (!freeze || typeof freeze !== 'object') return false
  const data = (freeze as { data?: { frozen?: unknown } }).data
  if (data?.frozen !== true) return false

  // Frozen is not enough on its own: a freeze with a live authority can be
  // thawed by that authority, so it is a loan rather than a soulbound token.
  // Absent authority is accepted because some indexers simply omit it, and the
  // frozen state is then the only signal they give; an explicit non-None one
  // is refused.
  const authority = (freeze as { authority?: unknown }).authority
  if (authority === undefined || authority === null || authority === 'None') return true
  if (typeof authority === 'object') return (authority as { type?: unknown }).type === 'None'
  return false
}

/* ── What a wallet holds ──────────────────────────────────────────────── */

/** One asset the wallet owns, as DAS describes it. */
export type OwnedDasAsset = {
  id: string
  /** On-chain metadata name, when the indexer has one. */
  name: string | null
}

export type OwnedAssetList =
  | { ok: true; assets: OwnedDasAsset[] }
  /** The query itself failed. Distinct from "the wallet holds nothing". */
  | { ok: false; reason: 'RPC_UNAVAILABLE' }

/**
 * Every non-burned asset `owner` holds, in one DAS page.
 *
 * `owner` is always a verified session address at the call site -- this
 * function has no opinion about where it came from, and no caller may pass a
 * client-supplied one. A failed query returns `RPC_UNAVAILABLE` rather than an
 * empty list, because "we could not ask" and "there is nothing" must not look
 * the same in the UI.
 *
 * One page of 1000 is deliberate: this is a profile-level view, not a wallet
 * indexer, and following pages would let a spammer's airdrops turn one page load
 * into unbounded RPC work. The caller reports the truncation.
 */
export async function listAssetsByOwner(
  input: { rpcUrl: string; owner: string },
  fetchImpl: typeof fetch = fetch,
): Promise<OwnedAssetList> {
  const page = await rpc<{ items?: DasAsset[] }>(
    input.rpcUrl,
    'getAssetsByOwner',
    { ownerAddress: input.owner, page: 1, limit: 1000 },
    fetchImpl,
  )

  if (!page.ok) return { ok: false, reason: 'RPC_UNAVAILABLE' }

  const items = Array.isArray(page.result.items) ? page.result.items : []
  const assets: OwnedDasAsset[] = []

  for (const asset of items) {
    if (typeof asset.id !== 'string' || asset.burnt === true) continue
    const name = asset.content?.metadata?.name
    assets.push({
      id: asset.id,
      name: typeof name === 'string' && name.trim() ? name.trim() : null,
    })
  }

  return { ok: true, assets }
}
