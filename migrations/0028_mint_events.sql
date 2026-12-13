-- F-097, F-100, F-098, F-063: the mint surface's durable state.
--
-- Three tables, one migration, because they ship together and none is useful
-- alone: the funnel needs somewhere to count, the tiers need somewhere to be
-- configured, and the badge overlay needs somewhere to record a correction
-- that is deliberately *not* a write to the chain.
--
-- Backup note: all three are additive. Nothing existing is altered, and
-- dropping the file's tables restores the previous behaviour exactly --
-- the funnel loses history, the tiers fall back to the code defaults, and a
-- corrected badge shows its on-chain template text again.

-- What happened on the way to a mint, one row per observed stage.
--
-- Deliberately not an audit log and deliberately not attributable to a person:
-- there is no wallet, no session, no IP and no user agent here. `profile_id` is
-- the only identity, it is the same public id the metadata URL already carries,
-- and it is SET NULL on delete so removing a profile does not erase the counts
-- it contributed. A stage that happened before a profile was known (the quote)
-- simply has no profile.
--
-- The unique index is the dedupe: a client that retries a POST, a second tab,
-- or a reload must not turn one conversion into five. The writer builds
-- `dedupe_key` from the asset for post-signature stages and from a time bucket
-- for the rest, so "the same event again" is a no-op rather than a new row.
CREATE TABLE mint_event (
  id         TEXT PRIMARY KEY,
  stage      TEXT NOT NULL CHECK (stage IN ('QUOTE', 'SIGNED', 'VERIFIED', 'SUCCESS', 'FAILURE')),
  profile_id TEXT REFERENCES profile(id) ON DELETE SET NULL,
  -- The Core asset, once there is one. Null for a quote.
  asset      TEXT,
  -- A fixed enum produced by the server (never a client string, never an RPC
  -- dump): NOT_FOUND, WRONG_OWNER, RPC_UNAVAILABLE, ...
  reason     TEXT,
  dedupe_key TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX mint_event_once ON mint_event (stage, dedupe_key);
CREATE INDEX mint_event_by_stage ON mint_event (stage, created_at);

-- Operator-controlled mint configuration, as key/value JSON.
--
-- The same shape as `feature_flag`, and for the same reason: a new setting is
-- a row plus code that knows its name, never a migration. Values are opaque
-- here and validated by `src/lib/mint/settings.ts` on every read, so a row
-- somebody hand-edited into nonsense degrades to the default instead of
-- throwing inside a quote.
--
-- Today: `donation_tiers` (F-100) and `onramp` (F-098).
CREATE TABLE mint_setting (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- F-063: an issuer/admin correction to what a badge *displays*, never to the
-- asset. A permanently frozen Core asset cannot be updated or revoked, so the
-- only honest remedy for a wrong name or description is an off-chain overlay
-- that says so out loud -- the badge page marks corrected fields and links the
-- original values, while the on-chain metadata stays exactly as minted.
--
-- One row per badge: the latest correction wins, and `reason` is required so
-- the overlay can never appear without an explanation. SET NULL fields mean
-- "leave this field as issued" rather than "clear it".
CREATE TABLE badge_correction (
  badge_id     TEXT PRIMARY KEY REFERENCES badge(id) ON DELETE CASCADE,
  name         TEXT,
  description  TEXT,
  reason       TEXT NOT NULL,
  corrected_by TEXT,
  corrected_at TEXT NOT NULL
);
