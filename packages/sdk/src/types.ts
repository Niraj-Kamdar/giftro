/**
 * The wire shapes of the public `/api/v1` surface, as `docs/openapi.yaml`
 * describes them.
 *
 * These are deliberately copied rather than imported from the Giftro app:
 * an SDK that reaches into the server's source is not an SDK, and it would
 * drag the Worker, D1 and wallet types into every consumer's build. The cost
 * is that a server-side change has to be mirrored here -- which is exactly
 * the review the versioned surface promises.
 */

export type ProfileKind = 'USER' | 'ORG'

export type Comm = {
  label: string
  handle: string
  icon?: string
  tone?: string
  pinned?: boolean
}

export type ProfileMint = {
  asset: string
  signature: string
  mintedAt: string
  donationLamports: number
  donationCents: number
}

export type Profile = {
  id: string
  handle: string
  kind: ProfileKind
  displayName: string
  title: string | null
  bio: string | null
  seed: number | null
  joinedOn: string
  comms: Comm[]
  bannerConfig: Record<string, unknown> | null
  bannerUrl: string | null
  ogUrl: string | null
  /** The owning wallet. Public in this response. */
  ownerId: string | null
  mint: ProfileMint | null
  rev: number
  createdAt: string
  updatedAt: string
  /** Theme/layout blob; present on real rows but not promised by the spec. */
  appearance?: Record<string, unknown> | null
}

export type ProfileList = {
  profiles: Profile[]
  total: number
}

export type BadgeKind = 'AWARD' | 'MEMBERSHIP' | 'ATTENDANCE'

export type BadgeStatus = 'PENDING' | 'CLAIMED' | 'REVOKED'

/** The badge wall entry: public, claimed, and never the claim code. */
export type BadgeOnSheet = {
  id: string
  kind: BadgeKind
  name: string
  issuerHandle: string
  issuerVerified: boolean
  issuedAt: string
}

/** The public badge detail. The claim code is not part of this projection. */
export type PublicBadge = {
  id: string
  kind: BadgeKind
  name: string
  description: string | null
  issuerHandle: string
  issuerDisplayName: string
  issuerVerified: boolean
  recipientHandle: string | null
  recipientDisplayName: string | null
  recipientWallet: string | null
  status: BadgeStatus
  note: string | null
  mintAddress: string | null
  issuedAt: string
  claimedAt: string | null
  revokedAt: string | null
}

export type OrgBadge = {
  id: string
  kind: BadgeKind
  templateName: string
  recipientHandle: string | null
  recipientDisplayName: string | null
  status: BadgeStatus
  issuedAt: string
}

export type OrgDetail = {
  profile: Profile
  verified: boolean
  badges: OrgBadge[]
}

export type SearchHit = {
  handle: string
  displayName: string
  title: string | null
  kind: ProfileKind
  seed: number | null
}

export type SearchResponse = {
  results: SearchHit[]
  total: number
  page: number
  pageSize: number
  pageCount: number
}

export type ProfileListParams = {
  kind?: ProfileKind
  q?: string
  /** 0-based, unlike search. */
  page?: number
  /** 1-100. */
  pageSize?: number
}

export type OrgListParams = Omit<ProfileListParams, 'kind'>

export type SearchSort = 'relevance' | 'newest' | 'handle'

export type SearchParams = {
  q?: string
  kind?: ProfileKind | 'ALL'
  sort?: SearchSort
  /** 1-based, unlike the profile list. */
  page?: number
  /** 1-50. */
  pageSize?: number
}
