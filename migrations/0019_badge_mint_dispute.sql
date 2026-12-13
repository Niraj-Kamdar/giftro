-- F-059 / F-071 / F-070 and F-132: the on-chain half of a badge, and what to
-- do when an on-chain badge is wrong.
--
-- A badge is a third-party claim, and `mint_address` has been its empty
-- on-chain slot since 0011. This migration fills the rest of that record and
-- adds the one honest remedy available once the asset exists: a flag.
--
-- Why a flag and not a revoke: the minted asset is a Metaplex Core asset with
-- a PermanentFreezeDelegate whose authority is None. Nobody -- this database
-- included -- can thaw, transfer or burn it. The off-chain row can be revoked,
-- but that only removes it from Giftro's own surfaces; the token stays in the
-- recipient's wallet forever. A dispute is therefore a statement *about* the
-- claim, never a deletion of it, and the UI has to say so.
--
-- The mint columns are the same cache-of-a-proved-fact that 0006 added to
-- profile: the chain is the record, and this row is what lets a page render
-- without a DAS round-trip. `mint_signature` and `minted_at` exist so a support
-- question ("did this badge really mint?") is answerable from D1 alone.

-- ---------------------------------------------------------------------------
-- The mint
-- ---------------------------------------------------------------------------
ALTER TABLE badge ADD COLUMN mint_signature TEXT;
ALTER TABLE badge ADD COLUMN minted_at TEXT;

-- One asset per badge, and no asset claimed by two badges. Partial because
-- most badges are unminted and a full index would be mostly NULLs. This is
-- also the race guard: two concurrent confirmations for one badge (or the
-- same asset claimed twice) cannot both commit.
CREATE UNIQUE INDEX badge_by_mint_address ON badge (mint_address)
  WHERE mint_address IS NOT NULL;

-- ---------------------------------------------------------------------------
-- The dispute (F-132)
-- ---------------------------------------------------------------------------
-- NONE   -- nothing has been said about this badge.
-- OPEN   -- an appeal (or an admin) says the claim is wrong; it is flagged.
-- CLEARED -- an admin looked and decided the claim stands; the reason and the
--            decision stay on the row so the next reader sees the history.
--
-- This is deliberately a column on badge rather than a separate table: a
-- badge can only be in one dispute state at a time, and every read that shows
-- a badge would otherwise need the join. The cost is that a second appeal
-- overwrites the first one's text -- accepted, because the admin_audit table
-- already keeps the durable record of every admin decision.
ALTER TABLE badge ADD COLUMN dispute_status TEXT NOT NULL DEFAULT 'NONE'
  CHECK (dispute_status IN ('NONE', 'OPEN', 'CLEARED'));
ALTER TABLE badge ADD COLUMN dispute_reason TEXT;
ALTER TABLE badge ADD COLUMN disputed_at TEXT;
ALTER TABLE badge ADD COLUMN dispute_resolved_at TEXT;
-- The Access identity that decided it ('dev' locally), or NULL for an appeal
-- that no admin has looked at yet. No FK: admins are not profiles.
ALTER TABLE badge ADD COLUMN dispute_resolved_by TEXT;
ALTER TABLE badge ADD COLUMN dispute_resolution TEXT;

-- The admin queue's read: open first, then whatever was decided most recently.
CREATE INDEX badge_by_dispute ON badge (dispute_status, disputed_at DESC);
