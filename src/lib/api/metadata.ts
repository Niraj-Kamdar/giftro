/**
 * The JSON a minted asset's `uri` points at.
 *
 * **Keyed by profile id, not handle.** The asset stores this URL permanently and
 * cannot be asked to update it, while a handle is not permanent — approving an
 * org request renames the incumbent, which would silently orphan every asset
 * minted under the old name. The id is the only identifier this database
 * guarantees will still resolve.
 *
 * Served live from D1 rather than pinned to IPFS/Arweave, which is the tradeoff
 * `plan-2.md` chose deliberately: the sheet evolves — quests land, XP rises,
 * levels go up — so a frozen snapshot would be wrong within a week. The cost is
 * that if this Worker is down the metadata is unavailable, and marketplaces
 * cache aggressively enough that updates do not propagate instantly.
 */

import { findProfileById, type Profile } from '../db/profile'
import { findPublicBadgeById, type PublicBadge } from '../db/badge'
import { listPublicQuestsByProfileId } from '../db/quest'
import { deriveProgression, profileUrl } from '../sheet/view'
import { badgeAura } from '../validation/badge'
import { json, notFound } from './http'

/**
 * Marketplaces re-read this occasionally, and a sheet changes at human speed.
 * Five minutes keeps a fresh level visible soon after it is earned without
 * every read costing two D1 queries.
 */
const CACHE_SECONDS = 300

export async function handleGetMintMetadata(db: D1Database, id: string): Promise<Response> {
  const profile = await findProfileById(db, id)
  if (!profile) return notFound('profile')

  const quests = await listPublicQuestsByProfileId(db, profile.id)
  const progression = deriveProgression(quests)

  const body: Record<string, unknown> = {
    name: profile.displayName,
    symbol: 'GIFTRO',
    description: describe(profile, progression.level),
    // `profileUrl` is the display form — no scheme, because the sheet prints it
    // on a card. A metadata consumer needs a link it can actually follow.
    external_url: `https://${profileUrl(profile.handle)}`,
    attributes: [
      { trait_type: 'Handle', value: profile.handle },
      { trait_type: 'Kind', value: profile.kind },
      { trait_type: 'Level', value: progression.level },
      { trait_type: 'Aura', value: progression.totalXp },
      { trait_type: 'Quests', value: quests.length },
      { trait_type: 'Joined', value: profile.joinedOn },
      ...(profile.title ? [{ trait_type: 'Title', value: profile.title }] : []),
    ],
  }

  // Omitted rather than emitted empty when there is no artwork yet: GIF export
  // is not wired up, so `banner_url` is null on every row today. A metadata
  // document with no `image` degrades to a name and traits; one with an `image`
  // pointing nowhere renders as a broken tile.
  const image = profile.bannerUrl ?? profile.ogUrl
  if (image) {
    body.image = image
    body.properties = { files: [{ uri: image, type: 'image/gif' }], category: 'image' }
  }

  return json(body, 200, {
    'cache-control': `public, max-age=${CACHE_SECONDS}`,
    // The sheet's own ETag already tracks `rev`, which bumps on every write
    // that changes what renders — including the quests counted above.
    etag: `"giftro-meta-${profile.id}-${profile.rev}"`,
  })
}

/**
 * The JSON a minted badge's `uri` points at.
 *
 * Keyed by badge id for the same reason the profile document is: the URI is
 * permanent while a template can be renamed and a recipient can change their
 * handle, so neither may appear in the path.
 *
 * A disputed badge is still served -- the asset exists and its metadata must
 * resolve -- but the flag is stated in the attributes and the description,
 * because a marketplace will not ask our UI what we think of the claim.
 */
export async function handleGetBadgeMintMetadata(
  db: D1Database,
  id: string,
): Promise<Response> {
  const badge = await findPublicBadgeById(db, id)
  if (!badge) return notFound('badge')

  const body: Record<string, unknown> = {
    name: badge.name,
    symbol: 'GIFTRO',
    description: describeBadge(badge),
    external_url: `https://giftro.fun/badge/${badge.id}`,
    attributes: [
      { trait_type: 'Kind', value: badge.kind },
      { trait_type: 'Issuer', value: badge.issuerHandle },
      { trait_type: 'Issuer Verified', value: badge.issuerVerified ? 'Yes' : 'No' },
      { trait_type: 'Recipient', value: badge.recipientHandle ?? badge.recipientWallet ?? 'Unknown' },
      { trait_type: 'Issued', value: badge.issuedAt.slice(0, 10) },
      { trait_type: 'Aura', value: badgeAura(badge.kind) },
      { trait_type: 'Disputed', value: badge.disputeStatus === 'OPEN' ? 'Yes' : 'No' },
    ],
  }

  return json(body, 200, {
    'cache-control': `public, max-age=${CACHE_SECONDS}`,
    etag: `"giftro-badge-meta-${badge.id}-${badge.disputeStatus}-${badge.claimedAt ?? ''}"`,
  })
}

function describeBadge(badge: PublicBadge): string {
  const recipient = badge.recipientHandle
    ? `@${badge.recipientHandle}`
    : badge.recipientWallet
      ? badge.recipientWallet
      : 'an unnamed recipient'
  const disputed =
    badge.disputeStatus === 'OPEN' ? ' This claim is currently disputed.' : ''
  return `${badge.kind} badge issued by @${badge.issuerHandle} to ${recipient} on Giftro.${disputed}`
}

function describe(profile: Profile, level: number): string {
  const who = profile.kind === 'ORG' ? 'An organisation' : 'A builder'
  const bio = profile.bio ? ` ${profile.bio}` : ''
  return `${who} on Giftro, at level ${level}.${bio}`.trim()
}
