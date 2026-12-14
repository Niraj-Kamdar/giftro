-- F-090: endorsements -- a written claim by one profile about another.
--
-- Deliberately not a vouch and not a vote. A vouch moves Aura through the
-- ledger; an endorsement is prose that says *why* somebody is worth knowing,
-- attributed to the profile that wrote it. It contributes no Aura in this
-- slice, and the two must not be conflated: one is a number with a contest
-- window, the other is a sentence its author can delete.
--
-- Backup note: this migration only adds a table and its indexes. Dropping
-- them restores the previous behaviour exactly -- the sheet simply renders no
-- endorsements -- and no existing row is touched.

CREATE TABLE endorsement (
  id                  TEXT PRIMARY KEY,
  -- Both ends cascade: an endorsement between two living profiles means
  -- nothing once either is gone, and the pair it was written for no longer
  -- exists. There is no SET NULL here on purpose -- unlike a report, there is
  -- nothing left to moderate once the author is deleted.
  endorser_profile_id TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  target_profile_id   TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,

  -- Cleaned and capped at 280 by the API (lib/validation/endorsement.ts).
  -- Repeated here as the last line of defence, so a hand-written row cannot
  -- put an unbounded essay on somebody's sheet.
  body                TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 280),

  created_at          TEXT NOT NULL,

  -- The target's own decision: hidden from the public wall, row kept. NULL
  -- means visible. Kept rather than deleted so the author cannot simply
  -- re-post the thing that was hidden, and so the pair stays unique.
  hidden_at           TEXT,

  -- Endorsing yourself is not an endorsement.
  CHECK (endorser_profile_id != target_profile_id)
);

-- One endorsement per pair, enforced by the index rather than a handler
-- check: two tabs posting at once race otherwise, and the second must be a
-- 409 rather than a duplicate row. Hiding does not free the pair.
CREATE UNIQUE INDEX endorsement_one_per_pair
  ON endorsement (endorser_profile_id, target_profile_id);

-- The sheet's read: this target's visible endorsements, newest first. The
-- hidden ones are excluded in the index order itself so the query does not
-- scan them.
CREATE INDEX endorsement_by_target
  ON endorsement (target_profile_id, hidden_at, created_at DESC);

-- "What has this profile written" -- for deleting an author's endorsements
-- with the profile (the FK covers it) and for any future author view.
CREATE INDEX endorsement_by_endorser
  ON endorsement (endorser_profile_id, created_at DESC);
