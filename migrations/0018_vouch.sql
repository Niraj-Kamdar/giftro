-- F-079 … F-087: Aura vouch cycles.
--
-- A cycle mints VOTEs from each profile's current Aura (roughly 10%), lets
-- people spend them on OTHER profiles, and resolves every profile's movement
-- once, atomically. The mechanism and its reasoning are in docs/aura-design.md;
-- the tunables are VOUCH_CONFIG in src/lib/aura/vouch.ts.
--
-- Aura itself stays derived (see 0012): this schema stores only what vouching
-- MOVED, as a ledger of deltas. A profile's displayed Aura is still
-- base + quests + badges + the sum of these deltas, computed at read time.
--
-- Deletion policy, per FK:
--   * Everything a profile did or received cascades with it. A vote has no
--     meaning without both ends, and a deleted sheet should not leave weight
--     pointing at nothing. The ledger cascades too: it explains a number on a
--     sheet that no longer exists.
--   * aura_ledger.cycle_id is SET NULL: a cycle is history, and the ledger's
--     job is to survive whatever it describes.
--
-- The two constraints this schema exists for:
--   * DOUBLE VOTING: UNIQUE (cycle_id, voter_profile_id, target_profile_id)
--     on vouch_vote, plus a CHECK that voter != target. A handler cannot
--     forget.
--   * DOUBLE RESOLUTION: resolution is one UPDATE ... WHERE status = 'OPEN',
--     every ledger write is guarded on that UPDATE's timestamp, and
--     aura_ledger_once_per_cycle makes a second application of the same kind
--     to the same profile in the same cycle a constraint violation.

-- ---------------------------------------------------------------------------
-- vouch_cycle -- one voting round, its frozen tunables and its outcome.
-- ---------------------------------------------------------------------------
CREATE TABLE vouch_cycle (
  id              TEXT PRIMARY KEY,
  -- DRAFT while budgets are being written, OPEN while votes are accepted,
  -- RESOLVED once (terminal). CANCELLED is for an abandoned draft.
  status          TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN (
                    'DRAFT',
                    'OPEN',
                    'RESOLVED',
                    'CANCELLED'
                  )),

  -- VOUCH_CONFIG as it was when this cycle opened. Frozen here on purpose:
  -- retuning the engine must never change a cycle already in flight, and a
  -- preview months later must reproduce the same numbers.
  config          TEXT NOT NULL,

  opened_at       TEXT,
  -- The Access identity that opened it ('dev' locally), or NULL for a draft.
  opened_by       TEXT,
  -- Votes after this instant are refused; NULL until the cycle opens.
  closes_at       TEXT,

  resolved_at     TEXT,
  resolved_by     TEXT,
  -- The contest window: a resolved profile may dispute its movement until
  -- this instant. NULL until resolution.
  contest_ends_at TEXT,

  -- Small JSON summary of what was committed (counts and totals). The
  -- per-profile detail lives in aura_ledger, which is authoritative.
  summary         TEXT,

  created_at      TEXT NOT NULL,

  -- A resolution is both fields or neither.
  CHECK ((status = 'RESOLVED') = (resolved_at IS NOT NULL)),
  -- An OPEN cycle always knows when it opened and when it closes.
  CHECK (status != 'OPEN' OR (opened_at IS NOT NULL AND closes_at IS NOT NULL))
);

-- At most one cycle in each live state. The partial unique index on the
-- status column itself is the constraint: while any row has status 'OPEN',
-- a second 'OPEN' row collides. Two admins clicking OPEN at once cannot both
-- win, and voting never has to guess which cycle it belongs to.
CREATE UNIQUE INDEX vouch_cycle_one_open ON vouch_cycle (status) WHERE status = 'OPEN';
CREATE UNIQUE INDEX vouch_cycle_one_draft ON vouch_cycle (status) WHERE status = 'DRAFT';

-- History reads newest first.
CREATE INDEX vouch_cycle_by_created ON vouch_cycle (created_at DESC);

-- ---------------------------------------------------------------------------
-- vouch_budget -- what one profile may spend in one cycle, and its snapshot.
-- ---------------------------------------------------------------------------
-- The row is written when the cycle opens, from that moment's Aura, and never
-- recomputed: a budget is a snapshot, so a later GitHub refresh cannot hand
-- somebody extra votes mid-cycle.
CREATE TABLE vouch_budget (
  cycle_id      TEXT NOT NULL REFERENCES vouch_cycle(id) ON DELETE CASCADE,
  profile_id    TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,

  -- Aura at the instant of issuance. Kept so a cycle can be re-explained and a
  -- budget re-derived without trusting whatever Aura is now.
  aura_at_issue INTEGER NOT NULL CHECK (aura_at_issue >= 0),
  -- Earned VOTEs (roughly 10% of aura_at_issue; zero below the sybil floor).
  votes_issued  INTEGER NOT NULL CHECK (votes_issued >= 0),
  -- Bought VOTEs (F-081), added by a verified purchase only.
  votes_bought  INTEGER NOT NULL DEFAULT 0 CHECK (votes_bought >= 0),
  -- Running total of votes cast. Incremented in the same batch as the vote.
  votes_spent   INTEGER NOT NULL DEFAULT 0 CHECK (votes_spent >= 0),

  created_at    TEXT NOT NULL,

  PRIMARY KEY (cycle_id, profile_id),

  -- Overspending is a constraint, not only a handler check. Casting is guarded
  -- on this too, so a race cannot spend the same VOTE twice.
  CHECK (votes_spent <= votes_issued + votes_bought)
);

CREATE INDEX vouch_budget_by_profile ON vouch_budget (profile_id, cycle_id);

-- ---------------------------------------------------------------------------
-- aura_purchase -- money buys VOTEs or vesting Aura, never an instant number.
-- ---------------------------------------------------------------------------
-- Both kinds start PENDING_PAYMENT and stay there until the existing Solana
-- quote/sign/verify pattern proves a payment. Nothing in this schema applies a
-- purchase on its own: a paid VOTES purchase adds to a budget, and a paid
-- VESTING_AURA purchase creates an aura_vesting row (always provisional).
--
-- `price_cents` is the server's quote in integer cents, like every money
-- column in this project. `quote` is the opaque Solana half (lamports,
-- treasury, mint, expiry) when payment wiring fills it in.
CREATE TABLE aura_purchase (
  id          TEXT PRIMARY KEY,
  profile_id  TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,

  kind        TEXT NOT NULL CHECK (kind IN ('VOTES', 'VESTING_AURA')),
  -- Exactly one of these is non-zero, matching kind.
  votes       INTEGER NOT NULL DEFAULT 0 CHECK (votes >= 0),
  aura        INTEGER NOT NULL DEFAULT 0 CHECK (aura >= 0),

  price_cents INTEGER NOT NULL CHECK (price_cents > 0),
  currency    TEXT NOT NULL DEFAULT 'USD',

  -- PENDING_PAYMENT is the only state this wave can create. PAID is set by a
  -- verified payment; APPLIED once its effect (budget or vesting) is written.
  status      TEXT NOT NULL DEFAULT 'PENDING_PAYMENT' CHECK (status IN (
                'PENDING_PAYMENT',
                'PAID',
                'APPLIED',
                'CANCELLED',
                'EXPIRED'
              )),

  -- Opaque JSON: the Solana quote this price came from.
  quote       TEXT,
  -- The wallet allowed to pay, from the session -- never the request body.
  wallet      TEXT,
  signature   TEXT,
  asset       TEXT,

  created_at  TEXT NOT NULL,
  paid_at     TEXT,
  applied_at  TEXT,

  CHECK ((kind = 'VOTES') = (votes > 0)),
  CHECK ((kind = 'VESTING_AURA') = (aura > 0)),
  -- Paid or applied is exactly "has a paid_at".
  CHECK ((status IN ('PAID', 'APPLIED')) = (paid_at IS NOT NULL)),
  CHECK ((status = 'APPLIED') = (applied_at IS NOT NULL))
);

CREATE INDEX aura_purchase_by_profile ON aura_purchase (profile_id, created_at DESC);
CREATE INDEX aura_purchase_by_status ON aura_purchase (status, created_at);

-- ---------------------------------------------------------------------------
-- aura_vesting -- bought Aura, visible immediately, locked over time.
-- ---------------------------------------------------------------------------
-- The design's rule is that a purchase is a hearing, not a verdict: the amount
-- shows at once (marked provisional) so it can be scrutinised, and it only
-- becomes settled Aura when the window closes. `vested` is what has locked in;
-- `contested` is what real vouchers voted down. The remainder is provisional.
CREATE TABLE aura_vesting (
  id          TEXT PRIMARY KEY,
  -- One vesting schedule per purchase, enforced by the UNIQUE.
  purchase_id TEXT NOT NULL UNIQUE REFERENCES aura_purchase(id) ON DELETE CASCADE,
  profile_id  TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,

  aura        INTEGER NOT NULL CHECK (aura > 0),
  vested      INTEGER NOT NULL DEFAULT 0 CHECK (vested >= 0),
  contested   INTEGER NOT NULL DEFAULT 0 CHECK (contested >= 0),

  status      TEXT NOT NULL DEFAULT 'VESTING' CHECK (status IN (
                'VESTING',
                'VESTED',
                'CONTESTED',
                'CANCELLED'
              )),

  starts_at   TEXT NOT NULL,
  ends_at     TEXT NOT NULL,
  created_at  TEXT NOT NULL,

  CHECK (vested <= aura),
  CHECK (contested <= aura - vested),
  CHECK (ends_at > starts_at)
);

CREATE INDEX aura_vesting_by_profile ON aura_vesting (profile_id, status, ends_at);

-- ---------------------------------------------------------------------------
-- vouch_vote -- one vote, one voter, one target, one cycle.
-- ---------------------------------------------------------------------------
CREATE TABLE vouch_vote (
  id                TEXT PRIMARY KEY,
  cycle_id          TEXT NOT NULL REFERENCES vouch_cycle(id) ON DELETE CASCADE,
  voter_profile_id  TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  target_profile_id TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,

  direction         TEXT NOT NULL CHECK (direction IN ('UP', 'DOWN')),
  -- VOTEs spent, after the per-target cap. Positive by construction.
  weight            INTEGER NOT NULL CHECK (weight > 0),

  -- Where the weight came from: earned budget, or a paid VOTE pack.
  source            TEXT NOT NULL DEFAULT 'BUDGET' CHECK (source IN ('BUDGET', 'PURCHASE')),
  purchase_id       TEXT REFERENCES aura_purchase(id) ON DELETE SET NULL,

  created_at        TEXT NOT NULL,

  -- THE double-vote constraint. A retry, a second tab or a race hits this
  -- index, never a handler check that could be forgotten.
  UNIQUE (cycle_id, voter_profile_id, target_profile_id),

  -- Voting on yourself is not a validation rule, it is nonsense.
  CHECK (voter_profile_id != target_profile_id),

  -- A vote belongs to a budget: no budget row, no vote. This is what lets the
  -- cast path be two statements in one batch -- the spend UPDATE always has a
  -- row to hit, and its CHECK (not a missing row) is what refuses overspend.
  FOREIGN KEY (cycle_id, voter_profile_id)
    REFERENCES vouch_budget (cycle_id, profile_id) ON DELETE CASCADE
);

-- The tally's read: every vote against one target in one cycle.
CREATE INDEX vouch_vote_by_target ON vouch_vote (cycle_id, target_profile_id);
-- "What did I cast this cycle", for the voter's own panel.
CREATE INDEX vouch_vote_by_voter ON vouch_vote (cycle_id, voter_profile_id);

-- ---------------------------------------------------------------------------
-- vouch_contest -- a resolved profile disputing its movement, once.
-- ---------------------------------------------------------------------------
CREATE TABLE vouch_contest (
  id          TEXT PRIMARY KEY,
  cycle_id    TEXT NOT NULL REFERENCES vouch_cycle(id) ON DELETE CASCADE,
  profile_id  TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,

  -- What this cycle did to the profile, copied from the committed ledger.
  delta       INTEGER NOT NULL,
  reason      TEXT,

  status      TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'UPHELD', 'DISMISSED')),

  created_at  TEXT NOT NULL,
  decided_at  TEXT,
  -- The Access identity that decided it ('dev' locally). No FK: admins are
  -- not profiles.
  decided_by  TEXT,
  resolution  TEXT,

  -- One complaint per profile per cycle. A second click is the same contest.
  UNIQUE (cycle_id, profile_id),
  -- A decision is both fields or neither.
  CHECK ((status = 'OPEN') = (decided_at IS NULL))
);

CREATE INDEX vouch_contest_by_status ON vouch_contest (status, created_at);

-- ---------------------------------------------------------------------------
-- aura_ledger -- every Aura point vouching ever moved, and why.
-- ---------------------------------------------------------------------------
-- Append-only. Each row is one movement with its running balance, so the
-- trail explains a profile's vouch Aura without replaying history.
--
-- `aura_before` / `aura_after` are the VOUCH LEDGER's running balance, not the
-- sheet's whole Aura: the sheet adds derived base, quest and badge points on
-- top (see src/lib/sheet/view.ts). Keeping the ledger self-contained is what
-- lets its CHECK hold without a snapshot of the rest of the world.
CREATE TABLE aura_ledger (
  id          INTEGER PRIMARY KEY,
  profile_id  TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  cycle_id    TEXT REFERENCES vouch_cycle(id) ON DELETE SET NULL,

  kind        TEXT NOT NULL CHECK (kind IN (
                'VOUCH_TARGET',
                'VOUCH_VOTER',
                'CONTEST',
                'VESTING'
              )),

  delta       INTEGER NOT NULL,
  aura_before INTEGER NOT NULL,
  aura_after  INTEGER NOT NULL,

  -- Small JSON naming what caused it (a cycle id, a vesting id, an actor).
  detail      TEXT,
  created_at  TEXT NOT NULL,

  -- The running balance is an invariant of the row, not something a reader
  -- has to trust. There is deliberately no `aura_after >= 0` here: this is the
  -- VOUCH component, and a downvote can legitimately push it negative while
  -- the profile's whole Aura (base + quests + badges + this) stays positive.
  -- The engine clamps the total at zero; the ledger only records its share.
  CHECK (aura_after = aura_before + delta)
);

CREATE INDEX aura_ledger_by_profile ON aura_ledger (profile_id, id);
CREATE INDEX aura_ledger_by_cycle ON aura_ledger (cycle_id, kind);

-- One target movement and one voter movement per profile per cycle, and one
-- contest reversal. A resolution that somehow ran twice fails here instead of
-- paying twice.
CREATE UNIQUE INDEX aura_ledger_once_per_cycle
  ON aura_ledger (cycle_id, profile_id, kind)
  WHERE cycle_id IS NOT NULL
    AND kind IN ('VOUCH_TARGET', 'VOUCH_VOTER', 'CONTEST');
