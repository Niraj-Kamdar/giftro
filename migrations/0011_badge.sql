-- F-054 … F-073: badges issued by orgs, off-chain first.
--
-- A badge is a third-party claim, which is the one thing on a sheet its owner
-- cannot write themselves. The issuer is a profile (an org), the recipient is
-- either a profile or a bare wallet, and the template is what makes "Devcon
-- 2026 attendee" one thing rather than a free-text string typed differently
-- every time.
--
-- The on-chain half (F-059, soulbound Metaplex Core) is deliberately NOT here.
-- `badge.mint_address` is the slot it will fill: NULL means off-chain, and a
-- verifier can later decide whether a non-NULL address is real. Nothing in
-- this slice reads or writes it.
--
-- Deletion policy, per FK:
--   * profile → everything it issued or received goes with it. A badge has no
--     meaning without both ends, and a deleted sheet should not leave claims
--     pointing at nothing.
--   * template → its badges go. There is no delete-template endpoint; this is
--     the database being honest about what a delete would mean.
--   * badge_audit keeps its row when a badge goes (SET NULL) because the log's
--     whole job is to survive the thing it describes.

-- F-069: the verified mark. Admin-reviewed, never bought. Off by default so
-- every existing row is unverified, which is the truthful state.
ALTER TABLE profile ADD COLUMN verified INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1));

-- ---------------------------------------------------------------------------
-- badge_template — what an org can issue. One per kind of claim.
-- ---------------------------------------------------------------------------
CREATE TABLE badge_template (
  id                TEXT PRIMARY KEY,
  issuer_profile_id TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,

  kind              TEXT NOT NULL CHECK (kind IN ('AWARD', 'MEMBERSHIP', 'ATTENDANCE')),
  name              TEXT NOT NULL,
  description       TEXT,

  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,

  -- Two templates with the same name at one org are indistinguishable in a
  -- dropdown, and issuing against the wrong one is not undoable.
  UNIQUE (issuer_profile_id, name)
);

CREATE INDEX badge_template_by_issuer ON badge_template (issuer_profile_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- org_member — who may act for an org besides the wallet that owns it.
-- ---------------------------------------------------------------------------
-- The owner is NOT required to have a row here: `profile.owner_id` is the
-- source of truth for OWNER, and this table grants the other roles. A row with
-- role OWNER is allowed for a future transfer, but it is not what makes the
-- owner the owner.
CREATE TABLE org_member (
  org_profile_id TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  wallet         TEXT NOT NULL,
  role           TEXT NOT NULL CHECK (role IN ('OWNER', 'ISSUER', 'VIEWER')),
  invited_by     TEXT,
  created_at     TEXT NOT NULL,

  PRIMARY KEY (org_profile_id, wallet)
);

-- "Which orgs can this wallet act for" is the manage-page lookup.
CREATE INDEX org_member_by_wallet ON org_member (wallet);

-- ---------------------------------------------------------------------------
-- badge — one claim, issued once.
-- ---------------------------------------------------------------------------
CREATE TABLE badge (
  id                   TEXT PRIMARY KEY,
  template_id          TEXT NOT NULL REFERENCES badge_template(id) ON DELETE CASCADE,
  -- Denormalised from the template so "everything this org issued" is one
  -- index scan rather than a join. Written from the template row, never from
  -- the request.
  issuer_profile_id    TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,

  -- A recipient is a profile, a wallet, or both: issuing by handle stores the
  -- profile (and its owner's wallet when it has one), issuing by wallet stores
  -- the wallet alone until that wallet claims it.
  recipient_profile_id TEXT REFERENCES profile(id) ON DELETE CASCADE,
  recipient_wallet     TEXT,

  status               TEXT NOT NULL CHECK (status IN ('PENDING', 'CLAIMED', 'REVOKED')),
  -- Shown to the issuer, redeemed by the recipient. Never rendered publicly.
  claim_code           TEXT,
  note                 TEXT,

  -- F-059's slot. NULL means this badge is off-chain, which is every badge
  -- this slice can create.
  mint_address         TEXT,

  issued_at            TEXT NOT NULL,
  claimed_at           TEXT,
  revoked_at           TEXT,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL,

  CHECK (recipient_profile_id IS NOT NULL OR recipient_wallet IS NOT NULL)
);

-- Double-issuing the same template to the same recipient is the mistake this
-- schema refuses. Two partial indexes because SQLite's UNIQUE treats NULLs as
-- distinct: one for the profile-addressed half, one for the wallet-addressed.
-- REVOKED rows are excluded on purpose -- a revoked badge may be issued again.
CREATE UNIQUE INDEX badge_once_per_profile
  ON badge (template_id, recipient_profile_id)
  WHERE recipient_profile_id IS NOT NULL AND status != 'REVOKED';

CREATE UNIQUE INDEX badge_once_per_wallet
  ON badge (template_id, recipient_wallet)
  WHERE recipient_wallet IS NOT NULL AND status != 'REVOKED';

CREATE UNIQUE INDEX badge_claim_code ON badge (claim_code) WHERE claim_code IS NOT NULL;

-- The sheet's read: this profile's claimed badges, newest first.
CREATE INDEX badge_by_recipient_profile ON badge (recipient_profile_id, status, issued_at DESC);
-- The claim page's read: pending badges for this wallet.
CREATE INDEX badge_by_recipient_wallet ON badge (recipient_wallet, status);
-- The org console's read.
CREATE INDEX badge_by_issuer ON badge (issuer_profile_id, issued_at DESC);
CREATE INDEX badge_by_template ON badge (template_id);

-- ---------------------------------------------------------------------------
-- badge_audit -- who did what, kept after the badge itself is gone.
-- ---------------------------------------------------------------------------
CREATE TABLE badge_audit (
  id                INTEGER PRIMARY KEY,
  issuer_profile_id TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  -- SET NULL, not CASCADE: the entry outlives its subject.
  badge_id          TEXT REFERENCES badge(id) ON DELETE SET NULL,
  template_id       TEXT REFERENCES badge_template(id) ON DELETE SET NULL,

  actor_wallet      TEXT,
  action            TEXT NOT NULL CHECK (action IN (
                      'TEMPLATE_CREATED',
                      'BADGE_ISSUED',
                      'BADGE_BATCH_ISSUED',
                      'BADGE_CLAIMED',
                      'BADGE_REVOKED',
                      'ORG_MEMBER_ADDED',
                      'ORG_MEMBER_REMOVED',
                      'ORG_VERIFIED',
                      'ORG_UNVERIFIED'
                    )),
  detail            TEXT,
  created_at        TEXT NOT NULL
);

CREATE INDEX badge_audit_by_issuer ON badge_audit (issuer_profile_id, created_at DESC);
CREATE INDEX badge_audit_by_badge ON badge_audit (badge_id);
