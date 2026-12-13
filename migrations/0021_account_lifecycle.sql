-- F-022, F-030 … F-035: the account lifecycle.
--
-- Four things an account owns beyond its profile row, each with a reason to be
-- a table instead of a column:
--
--   * linked_wallet    -- extra wallets that may act for one profile. Ownership
--                         stays profile.owner_id; this is everything else, and
--                         the primary is always the owner_id.
--   * handle_alias     -- where a renamed profile used to live, so the old URL
--                         keeps working and can never be re-claimed.
--   * invite_wave / invite_code / invite_redemption
--                      -- beta supply control. A code is stored as a hash, and
--                         redemption is tied to the profile it created.
--   * recovery_token   -- a single-use, expiring email magic link. Only the
--                         SHA-256 of the token is stored.
--
-- Deletion policy, per FK: everything here belongs to a profile, so everything
-- cascades with it. A deleted profile releases its handle, its aliases, its
-- linked wallets, its invite redemption and any outstanding recovery links.
-- The one deliberate exception is invite_code itself, which is the admin's,
-- not the redeemer's.

-- ---------------------------------------------------------------------------
-- linked_wallet -- F-022: a second wallet that may sign in for this profile.
-- ---------------------------------------------------------------------------
-- Deliberately does NOT hold the primary wallet: profile.owner_id is the
-- primary, and keeping it in one place is what makes "set primary" a swap
-- rather than a flag that can disagree with ownership. A profile's wallets are
-- therefore [owner_id, ...linked_wallet rows].
--
-- `address` is UNIQUE across the table, and the triggers below extend that to
-- the profile table: one wallet controls at most one profile. The uniqueness
-- cannot live in a single index because it spans two tables, so it is enforced
-- at every write edge instead of only in the handler that happens to remember.
CREATE TABLE linked_wallet (
  profile_id TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  address    TEXT NOT NULL,
  -- Optional human label ("hardware", "phone"). Never rendered publicly.
  label      TEXT,
  created_at TEXT NOT NULL,

  PRIMARY KEY (profile_id, address)
);

CREATE UNIQUE INDEX linked_wallet_by_address ON linked_wallet (address);

-- A linked wallet may not already own a profile.
CREATE TRIGGER linked_wallet_not_an_owner
BEFORE INSERT ON linked_wallet
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM profile WHERE owner_id = NEW.address)
BEGIN
  SELECT RAISE(ABORT, 'wallet already owns a profile');
END;

-- ...and a profile may not be created for a wallet that is linked elsewhere.
CREATE TRIGGER profile_owner_not_linked_insert
BEFORE INSERT ON profile
FOR EACH ROW
WHEN NEW.owner_id IS NOT NULL
 AND EXISTS (SELECT 1 FROM linked_wallet WHERE address = NEW.owner_id)
BEGIN
  SELECT RAISE(ABORT, 'wallet is linked to another profile');
END;

-- Same rule when ownership moves (set-primary swaps owner_id). Excludes this
-- profile's own rows so a swap that deletes first is not blocked by itself.
CREATE TRIGGER profile_owner_not_linked_update
BEFORE UPDATE OF owner_id ON profile
FOR EACH ROW
WHEN NEW.owner_id IS NOT NULL
 AND EXISTS (
   SELECT 1 FROM linked_wallet
    WHERE address = NEW.owner_id AND profile_id <> NEW.id
 )
BEGIN
  SELECT RAISE(ABORT, 'wallet is linked to another profile');
END;

-- ---------------------------------------------------------------------------
-- handle_alias -- F-032: where this profile used to live.
-- ---------------------------------------------------------------------------
-- One row per rename. The redirect is a 301 from `handle` to the profile's
-- current handle, so a shared link keeps working.
--
-- The triggers are the security property: an alias can never shadow a live
-- profile, and a profile can never be created or renamed *into* somebody
-- else's alias. Without those, "redirect the old URL" would be a handle
-- squatting primitive -- wait for a profile to rename, then claim its old
-- name and inherit its links.
CREATE TABLE handle_alias (
  handle     TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);

CREATE INDEX handle_alias_by_profile ON handle_alias (profile_id, created_at DESC);

CREATE TRIGGER handle_alias_not_a_profile
BEFORE INSERT ON handle_alias
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM profile WHERE handle = NEW.handle)
BEGIN
  SELECT RAISE(ABORT, 'handle is in use');
END;

CREATE TRIGGER profile_handle_not_an_alias_insert
BEFORE INSERT ON profile
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM handle_alias WHERE handle = NEW.handle)
BEGIN
  SELECT RAISE(ABORT, 'handle is an alias');
END;

CREATE TRIGGER profile_handle_not_an_alias_update
BEFORE UPDATE OF handle ON profile
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM handle_alias WHERE handle = NEW.handle)
BEGIN
  SELECT RAISE(ABORT, 'handle is an alias');
END;

-- ---------------------------------------------------------------------------
-- invite_wave / invite_code / invite_redemption -- F-034: beta supply.
-- ---------------------------------------------------------------------------
-- A wave groups codes. `gated = 1` means claiming a handle requires a valid
-- code from that wave; with no gated wave everything stays open, which is the
-- default. Flipping a wave on or off is an admin write, not a deploy.
CREATE TABLE invite_wave (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  gated      INTEGER NOT NULL DEFAULT 0 CHECK (gated IN (0, 1)),
  created_at TEXT NOT NULL,
  -- The Access identity that made it ('dev' locally). No FK: admins are not
  -- profiles.
  created_by TEXT,
  archived_at TEXT
);

-- The code itself is NEVER stored: `code_hash` is a SHA-256 of the normalized
-- text, exactly like an API key. It is shown once, in the response that made it.
CREATE TABLE invite_code (
  id         TEXT PRIMARY KEY,
  wave_id    TEXT NOT NULL REFERENCES invite_wave(id) ON DELETE CASCADE,
  code_hash  TEXT NOT NULL UNIQUE,
  label      TEXT,
  max_uses   INTEGER NOT NULL DEFAULT 1 CHECK (max_uses >= 1),
  expires_at TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT,
  revoked_at TEXT
);

CREATE INDEX invite_code_by_wave ON invite_code (wave_id, created_at DESC);

-- One redemption per profile, and uses are COUNTed rather than stored, so a
-- deleted profile returns its seat instead of leaving a counter that lies.
CREATE TABLE invite_redemption (
  code_id     TEXT NOT NULL REFERENCES invite_code(id) ON DELETE CASCADE,
  profile_id  TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  redeemed_at TEXT NOT NULL,

  PRIMARY KEY (code_id, profile_id)
);

CREATE UNIQUE INDEX invite_redemption_one_per_profile
  ON invite_redemption (profile_id);

-- The capacity check runs in the database, not only in the handler: two
-- requests racing the last seat both pass a pre-read, and only this trigger
-- makes the second one fail (rolling back the profile insert in the same batch).
CREATE TRIGGER invite_redemption_capacity
BEFORE INSERT ON invite_redemption
FOR EACH ROW
WHEN (SELECT COUNT(*) FROM invite_redemption WHERE code_id = NEW.code_id)
     >= (SELECT max_uses FROM invite_code WHERE id = NEW.code_id)
BEGIN
  SELECT RAISE(ABORT, 'invite code is exhausted');
END;

-- Revoked and expired codes fail here too, in the same transaction that would
-- have created the profile.
CREATE TRIGGER invite_redemption_usable
BEFORE INSERT ON invite_redemption
FOR EACH ROW
WHEN NOT EXISTS (
  SELECT 1 FROM invite_code
   WHERE id = NEW.code_id
     AND revoked_at IS NULL
     AND (expires_at IS NULL OR expires_at > NEW.redeemed_at)
)
BEGIN
  SELECT RAISE(ABORT, 'invite code is not usable');
END;

-- ---------------------------------------------------------------------------
-- recovery_token -- F-035: a single-use email magic link.
-- ---------------------------------------------------------------------------
-- Only `token_hash` is stored (SHA-256 hex), for the same reason an API key is:
-- the link is a bearer credential, and a database read must not hand somebody
-- a working one.
--
-- Single use is the `used_at IS NULL` condition on the UPDATE that consumes it,
-- so a replay -- or two clicks racing -- matches at most one caller. `expires_at`
-- is checked in the same statement, not by a sweep that might not have run.
CREATE TABLE recovery_token (
  id         TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at    TEXT
);

CREATE INDEX recovery_token_by_profile ON recovery_token (profile_id, created_at DESC);
CREATE INDEX recovery_token_expiry ON recovery_token (expires_at);

-- Recovery asks "which profile has this address", the one read account_email
-- could not serve before. Not UNIQUE: an org and a person may share an inbox,
-- and recovery has to handle that rather than reject the second signup.
CREATE INDEX account_email_by_email ON account_email (email);
