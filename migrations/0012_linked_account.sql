-- F-063/F-065/F-075/F-076: linked accounts, the raw material of base Aura.
--
-- Aura is DERIVED, never stored. This table keeps what a provider actually
-- returned -- account age, followers, repos, stars -- and the score is a pure
-- function over that (src/lib/aura/score.ts). Two consequences, both wanted:
-- changing the formula re-scores every profile without a data migration, and a
-- client can never hand us a number to store.
--
-- `score` is the last derived base score, written server-side on refresh for
-- diagnostics only. Every read path recomputes from `signals`; nothing renders
-- this column.
--
-- `signals` is opaque JSON by design: while a link is pending it holds the
-- challenge token, once verified it holds the GitHub signal snapshot. Readers
-- must parse defensively (like banner_config), never assume a shape.
--
-- Deletion: a linked account is part of a profile, so it goes with it. That
-- also releases the username for a future link.
CREATE TABLE linked_account (
  profile_id   TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  provider     TEXT NOT NULL CHECK (provider IN ('GITHUB', 'X')),
  username     TEXT NOT NULL CHECK (length(username) BETWEEN 1 AND 64),
  -- 0 = challenge issued, 1 = the provider proved the account is theirs.
  verified     INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1)),
  score        INTEGER NOT NULL DEFAULT 0 CHECK (score >= 0),
  signals      TEXT,
  linked_at    TEXT NOT NULL,
  refreshed_at TEXT,

  UNIQUE (profile_id, provider)
);

-- One verified GitHub account may back only one Giftro profile. Without this,
-- one person (or one bought account) is Aura for every sheet they claim, which
-- is exactly what the signal is supposed to make expensive. Case-insensitive
-- because GitHub logins are. Pending rows are excluded on purpose: an
-- unverified challenge blocks nobody.
CREATE UNIQUE INDEX linked_account_once_verified
  ON linked_account (provider, username COLLATE NOCASE)
  WHERE verified = 1;
