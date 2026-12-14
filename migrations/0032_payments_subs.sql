-- F-081, F-082, F-108: paid VOTEs / vesting Aura, and org subscription plans.
--
-- Two things are added here and they share one property: money is never
-- allowed to become a number by itself.
--
--   * A payment is a RECEIPT. One on-chain signature can pay for exactly one
--     thing, ever -- the PRIMARY KEY is the signature, so a replayed proof is
--     a constraint violation no handler can forget. `purpose` and
--     `reference_id` say what it bought; there is deliberately no FK on the
--     reference, because the receipt has to outlive the row it describes.
--     Deleting a purchase must not make its signature payable again.
--
--   * An org plan is an ENTITLEMENT with a history. `org_subscription` holds
--     the current plan (absent means FREE), and `org_plan_purchase` holds a
--     PENDING_PAYMENT record until a verified payment exists. A purchase
--     never edits the entitlement directly: applying it is one batch, guarded
--     on the purchase still being pending.
--
-- Grandfathering: every org that exists when this migration runs keeps the
-- access it had. It gets the ORG plan, ACTIVE, with no end date and NO
-- paid_at -- ownership preserved, no payment invented. That is the same
-- stance 0026 took for themes before they had a price.

-- ---------------------------------------------------------------------------
-- payment_receipt -- one verified on-chain transfer, spendable once.
-- ---------------------------------------------------------------------------
CREATE TABLE payment_receipt (
  -- The Solana transaction signature. Primary key IS the replay guard.
  signature    TEXT PRIMARY KEY,

  purpose      TEXT NOT NULL CHECK (purpose IN ('AURA_PURCHASE', 'ORG_SUBSCRIPTION')),
  -- aura_purchase.id or org_plan_purchase.id. No FK: see the header.
  reference_id TEXT NOT NULL,

  -- Who paid, as the chain proved it (the transfer's source), never a body
  -- field. SET NULL because the receipt must survive the profile.
  profile_id   TEXT REFERENCES profile(id) ON DELETE SET NULL,
  wallet       TEXT NOT NULL,

  -- What actually moved, from the transaction: integer lamports and the
  -- server's price in integer cents. No floating dollar figure is stored.
  lamports     INTEGER NOT NULL CHECK (lamports > 0),
  price_cents  INTEGER NOT NULL CHECK (price_cents > 0),

  created_at   TEXT NOT NULL
);

CREATE INDEX payment_receipt_by_reference ON payment_receipt (purpose, reference_id);
CREATE INDEX payment_receipt_by_profile ON payment_receipt (profile_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- org_subscription -- the plan an org currently has. No row means FREE.
-- ---------------------------------------------------------------------------
-- One row per org: a plan is current state, not history; the history is the
-- purchase rows below plus payment_receipt. A plan that lapses stays as a row
-- with an `ends_at` in the past -- the resolver treats that as FREE, so an
-- expired subscription is visible rather than silently deleted.
CREATE TABLE org_subscription (
  org_profile_id TEXT PRIMARY KEY REFERENCES profile(id) ON DELETE CASCADE,

  plan           TEXT NOT NULL CHECK (plan IN ('ORG', 'ORG_PLUS')),
  status         TEXT NOT NULL DEFAULT 'ACTIVE'
                 CHECK (status IN ('ACTIVE', 'EXPIRED', 'CANCELLED')),

  -- Where this plan came from. GRANDFATHERED is access preserved, not a
  -- payment: it is ACTIVE with no paid_at and no end date, and nothing in the
  -- API can create one.
  source         TEXT NOT NULL CHECK (source IN ('GRANDFATHERED', 'PURCHASE')),

  started_at     TEXT NOT NULL,
  -- NULL only for a grandfathered plan, which has no term to run out.
  ends_at        TEXT,
  -- Set by a verified payment. NULL is the honest value for a grandfather.
  paid_at        TEXT,
  signature      TEXT,

  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,

  CHECK (source != 'GRANDFATHERED' OR (paid_at IS NULL AND ends_at IS NULL)),
  CHECK (source != 'PURCHASE' OR paid_at IS NOT NULL),
  CHECK (ends_at IS NULL OR ends_at > started_at)
);

CREATE INDEX org_subscription_by_status ON org_subscription (status, ends_at);

-- Existing orgs keep what they had. No end date, no payment claimed.
INSERT INTO org_subscription
  (org_profile_id, plan, status, source, started_at, ends_at, paid_at, signature,
   created_at, updated_at)
SELECT id,
       'ORG',
       'ACTIVE',
       'GRANDFATHERED',
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       NULL,
       NULL,
       NULL,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM profile
 WHERE kind = 'ORG';

-- ---------------------------------------------------------------------------
-- org_plan_purchase -- the PENDING_PAYMENT half of a plan change.
-- ---------------------------------------------------------------------------
-- Mirrors aura_purchase: the server writes the price, the client pays with its
-- own wallet, and only a verified transfer moves it to APPLIED. There is no
-- auto-renew column and no recurring mandate -- one purchase is one term, and
-- the UI says so.
CREATE TABLE org_plan_purchase (
  id             TEXT PRIMARY KEY,
  org_profile_id TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,

  plan           TEXT NOT NULL CHECK (plan IN ('ORG', 'ORG_PLUS')),
  -- The server's price in integer cents. The client never supplies it.
  price_cents    INTEGER NOT NULL CHECK (price_cents > 0),

  status         TEXT NOT NULL DEFAULT 'PENDING_PAYMENT' CHECK (status IN (
                   'PENDING_PAYMENT',
                   'PAID',
                   'APPLIED',
                   'CANCELLED',
                   'EXPIRED'
                 )),

  -- Opaque JSON: lamports, treasury, rpc, expiry. Written by the quote.
  quote          TEXT,
  -- The wallet allowed to pay, from the session -- never the request body.
  wallet         TEXT,
  signature      TEXT,

  created_at     TEXT NOT NULL,
  paid_at        TEXT,
  applied_at     TEXT,

  CHECK (status != 'PENDING_PAYMENT' OR quote IS NOT NULL),
  CHECK ((status IN ('PAID', 'APPLIED')) = (paid_at IS NOT NULL)),
  CHECK ((status = 'APPLIED') = (applied_at IS NOT NULL))
);

CREATE INDEX org_plan_purchase_by_org ON org_plan_purchase (org_profile_id, created_at DESC);
CREATE INDEX org_plan_purchase_by_status ON org_plan_purchase (status, created_at);

-- One checkout at a time per org. A second quote cancels the first in the same
-- statement pair, so a stale quote can never be paid by accident later.
CREATE UNIQUE INDEX org_plan_purchase_one_pending
  ON org_plan_purchase (org_profile_id) WHERE status = 'PENDING_PAYMENT';

-- aura_purchase already has a `signature` column; the receipt table is the
-- cross-purpose replay guard, but within this table a signature must still
-- name one purchase. A partial index because most rows are unpaid (NULL).
CREATE UNIQUE INDEX aura_purchase_one_signature
  ON aura_purchase (signature) WHERE signature IS NOT NULL;
