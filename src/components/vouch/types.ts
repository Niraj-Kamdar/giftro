// Shapes of the vouch API as the browser sees them. Structural copies, so a
// component never imports the server's D1 modules -- not even for types it
// would be tempting to share.

export type CycleStatus = 'DRAFT' | 'OPEN' | 'RESOLVED' | 'CANCELLED'

export type CycleView = {
  id: string
  status: CycleStatus
  openedAt: string | null
  closesAt: string | null
  resolvedAt: string | null
  contestEndsAt: string | null
  summary: Record<string, number> | null
}

export type BudgetView = {
  cycleId: string
  profileId: string
  auraAtIssue: number
  votesIssued: number
  votesBought: number
  votesSpent: number
  remaining: number
}

export type VoteView = {
  id: string
  cycleId: string
  cycleStatus: CycleStatus
  voterHandle: string
  targetHandle: string
  direction: 'UP' | 'DOWN'
  weight: number
  source: 'BUDGET' | 'PURCHASE'
  createdAt: string
}

export type ContestView = {
  id: string
  cycleId: string
  handle: string
  delta: number
  reason: string | null
  status: 'OPEN' | 'UPHELD' | 'DISMISSED'
  createdAt: string
  decidedAt: string | null
  resolution: string | null
}

export type ContestableMove = {
  cycleId: string
  resolvedAt: string
  contestEndsAt: string
  delta: number
  contestStatus: 'OPEN' | 'UPHELD' | 'DISMISSED' | null
}

export type VestingView = {
  id: string
  aura: number
  vested: number
  contested: number
  provisional: number
  status: 'VESTING' | 'VESTED' | 'CONTESTED' | 'CANCELLED'
  startsAt: string
  endsAt: string
}

export type PurchaseView = {
  id: string
  kind: 'VOTES' | 'VESTING_AURA'
  votes: number
  aura: number
  priceCents: number
  status: 'PENDING_PAYMENT' | 'PAID' | 'APPLIED' | 'CANCELLED' | 'EXPIRED'
  createdAt: string
  /** The server's Solana quote, or null when the row has none. */
  payment: PaymentQuoteView | null
}

/** The payment half of a quote, structurally copied from the server. */
export type PaymentQuoteView = {
  lamports: number
  treasury: string
  cluster: 'devnet' | 'mainnet-beta'
  rpcUrl: string
  /** Unix seconds. */
  expiresAt: number
  priceCents: number
}

/** One payable thing: what the dialog signs, and where it reports back. */
export type PaymentTarget = {
  id: string
  label: string
  priceCents: number
  payment: PaymentQuoteView
  verifyPath: string
}

export type Limits = {
  budgetRate: number
  minAuraToVote: number
  maxWeightPerTarget: number
  voteUnit: number
  targetCeilingRate: number
  targetFloorRate: number
  contestWindowHours: number
  vestingDays: number
}

export type VouchStateView = {
  profile: { handle: string; displayName: string }
  cycle: CycleView | null
  budget: BudgetView | null
  aura: { settled: number; provisional: number; total: number }
  limits: Limits
  votesCast: VoteView[]
  votesReceived: VoteView[]
  contests: ContestView[]
  contestable: ContestableMove[]
  vesting: VestingView[]
  purchases: PurchaseView[]
}

export type PurchaseMenu = {
  votes: { kind: 'VOTES'; packSize: number; priceCents: number; spendOn: string }
  vestingAura: {
    kind: 'VESTING_AURA'
    packSize: number
    priceCents: number
    vestsOverDays: number
  }
  maxPacks: number
}

export type PurchasesView = {
  menu: PurchaseMenu
  purchases: PurchaseView[]
  vesting: VestingView[]
}
