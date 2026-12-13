-- F-103 … F-114: the growth surfaces.
--
-- Eight features share one migration because they share one property: none of
-- them changes what a sheet IS. A referral is an edge between two profiles, a
-- short link is a redirect, a featured row is curation, a theme purchase is an
-- ownership record, a waitlist row is a contact before there is a profile at
-- all. Keeping them together keeps the cascade policy in one place too.
--
-- Deletion policy, per FK:
--   * Everything that belongs to a profile cascades with it: a deleted sheet
--     leaves no link pointing at it, no featured placement for nothing, no
--     theme it no longer owns.
--   * profile.referred_by is SET NULL instead: deleting the inviter must not
--     delete the person they invited.
--   * waitlist has no profile FK at all -- it exists before signup.

-- ---------------------------------------------------------------------------
-- F-103: referral attribution.
-- ---------------------------------------------------------------------------
-- `referral_code` is the public, shareable half (giftro.fun/ref/<code>);
-- `referred_by` is the edge it resolves to, written once when the invited
-- profile is created. Both are nullable: every row before this migration has
-- neither, and a profile that never shares has no code until it asks for one.
ALTER TABLE profile ADD COLUMN referral_code TEXT;
ALTER TABLE profile ADD COLUMN referred_by TEXT REFERENCES profile(id) ON DELETE SET NULL;

-- SQLite's UNIQUE treats NULLs as distinct, so the partial index is what makes
-- "no code" free while a code, once generated, is unique.
CREATE UNIQUE INDEX profile_referral_code ON profile (referral_code)
  WHERE referral_code IS NOT NULL;
CREATE INDEX profile_referred_by ON profile (referred_by);

-- Attribution happens once, right after the invited profile exists, through
-- the UPDATE in src/lib/growth/referral.ts. These triggers are the schema's
-- half of the invariants that module relies on:
--   * nobody refers themselves (the wallet-level check lives in the handler),
--   * an edge is never rewritten afterwards, so a referral graph can only
--     grow forward in time and cannot be turned into a cycle by an update.
CREATE TRIGGER profile_referral_not_self_insert
BEFORE INSERT ON profile
FOR EACH ROW
WHEN NEW.referred_by IS NOT NULL AND NEW.referred_by = NEW.id
BEGIN
  SELECT RAISE(ABORT, 'REFERRAL_SELF');
END;

CREATE TRIGGER profile_referral_not_self
BEFORE UPDATE OF referred_by ON profile
FOR EACH ROW
WHEN NEW.referred_by IS NOT NULL AND NEW.referred_by = NEW.id
BEGIN
  SELECT RAISE(ABORT, 'REFERRAL_SELF');
END;

-- The immutability rule is about REWRITING the edge, not clearing it: the
-- ON DELETE SET NULL cascade is itself an UPDATE to NULL when a referrer is
-- deleted, and refusing that would make deleting a profile fail. A clear is
-- harmless (it can only lower a count), while a rewrite could hand somebody
-- else's referred profiles to a different inviter.
CREATE TRIGGER profile_referral_is_immutable
BEFORE UPDATE OF referred_by ON profile
FOR EACH ROW
WHEN OLD.referred_by IS NOT NULL
 AND NEW.referred_by IS NOT NULL
 AND NEW.referred_by IS NOT OLD.referred_by
BEGIN
  SELECT RAISE(ABORT, 'REFERRAL_IMMUTABLE');
END;

-- ---------------------------------------------------------------------------
-- F-105: short links.
-- ---------------------------------------------------------------------------
-- One row is one /go/<code> redirect, owned by a profile. The target is
-- exactly one of a profile (stored by id so a rename keeps working) or an
-- https URL (stored as text, re-validated on the way out). The CHECK is the
-- schema's half of "never both, never neither"; the URL allowlist is
-- src/lib/growth/links.ts.
CREATE TABLE short_link (
  id                TEXT PRIMARY KEY,
  profile_id        TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,

  -- Lowercase, URL-safe, unique across every owner. This is the whole path
  -- segment, so it is validated in one place and never trusted as a URL.
  code              TEXT NOT NULL UNIQUE,

  target_profile_id TEXT REFERENCES profile(id) ON DELETE CASCADE,
  target_url        TEXT,

  -- Incremented by the redirect itself. A counter, not analytics: it says how
  -- many times the link answered, not who followed it.
  clicks            INTEGER NOT NULL DEFAULT 0 CHECK (clicks >= 0),

  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,

  CHECK ((target_profile_id IS NOT NULL) + (target_url IS NOT NULL) = 1)
);

CREATE INDEX short_link_by_profile ON short_link (profile_id, created_at DESC);
-- Deleting a target profile cascades its inbound links away; this index makes
-- that cascade a lookup rather than a scan.
CREATE INDEX short_link_by_target ON short_link (target_profile_id);

-- ---------------------------------------------------------------------------
-- F-106: featured placement.
-- ---------------------------------------------------------------------------
-- Curated by an admin, explicitly labelled in the UI, and never a trust claim:
-- nothing here feeds Aura, level or search rank. `sponsored` is what lets the
-- label be honest -- a paid placement says SPONSORED, an editorial one says
-- FEATURED.
CREATE TABLE featured_profile (
  profile_id TEXT PRIMARY KEY REFERENCES profile(id) ON DELETE CASCADE,
  sort       INTEGER NOT NULL DEFAULT 0,
  blurb      TEXT,
  sponsored  INTEGER NOT NULL DEFAULT 0 CHECK (sponsored IN (0, 1)),
  active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX featured_profile_order ON featured_profile (active, sort, created_at);

-- ---------------------------------------------------------------------------
-- F-107: premium theme ownership.
-- ---------------------------------------------------------------------------
-- A cosmetic purchase, never trust: owning a theme changes how a sheet looks
-- and nothing else -- not Aura, not rank, not what a badge claims. Like
-- aura_purchase, the only state this wave can create is PENDING_PAYMENT; OWNED
-- is written by a verified payment, which is not wired yet. No fake payment,
-- no silent grant.
CREATE TABLE theme_ownership (
  profile_id TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  -- Matched against SHEET_THEMES in src/lib/sheet/appearance.ts. A row for a
  -- theme the running build does not know is ignored there.
  theme_id   TEXT NOT NULL,

  status     TEXT NOT NULL DEFAULT 'PENDING_PAYMENT' CHECK (status IN (
               'PENDING_PAYMENT',
               'OWNED',
               'CANCELLED',
               'EXPIRED'
             )),

  -- The server's quote in integer cents, like every money column here.
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),

  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- Set by a verified payment. A legacy grant (the backfill below) is OWNED
  -- with a NULL here on purpose: it is ownership preserved, not a payment
  -- invented, and nothing in the API can create an OWNED row.
  paid_at    TEXT,

  PRIMARY KEY (profile_id, theme_id),
  CHECK (paid_at IS NULL OR status = 'OWNED')
);

CREATE INDEX theme_ownership_by_profile ON theme_ownership (profile_id, status);

-- Grandfathering: before this migration every theme was free, so a profile
-- already wearing solar or mono picked it honestly. Taking it away because it
-- now has a price would be a regression, and marking it as PAID would be a
-- lie. The row is OWNED, price 0, paid_at NULL -- ownership preserved, no
-- payment claimed.
INSERT INTO theme_ownership
  (profile_id, theme_id, status, price_cents, created_at, updated_at, paid_at)
SELECT id,
       json_extract(appearance, '$.theme'),
       'OWNED',
       0,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       NULL
  FROM profile
 WHERE appearance IS NOT NULL
   AND json_valid(appearance)
   AND json_extract(appearance, '$.theme') IN ('solar', 'mono');

-- The gate, in the schema rather than only in the picker: a premium theme in
-- profile.appearance is refused unless this profile owns it. The editor can be
-- bypassed by a crafted PATCH; this cannot. The premium ids are spelled out
-- here on purpose -- SQL cannot import appearance.ts -- and
-- test/unit/growth-themes.test.ts asserts this list matches the `premium`
-- flags there, so the two cannot drift silently.
--
-- `json_valid` guards a hand-written row: json_extract() on malformed JSON
-- raises, and a trigger must not turn "this row is junk" into "nothing can be
-- saved". Junk simply falls through and the sheet's resolver handles it.
CREATE TRIGGER theme_gate_on_insert
BEFORE INSERT ON profile
FOR EACH ROW
WHEN NEW.appearance IS NOT NULL
 AND json_valid(NEW.appearance)
 AND json_extract(NEW.appearance, '$.theme') IN ('solar', 'mono')
BEGIN
  SELECT RAISE(ABORT, 'THEME_NOT_OWNED')
  WHERE NOT EXISTS (
    SELECT 1 FROM theme_ownership
     WHERE profile_id = NEW.id
       AND theme_id = json_extract(NEW.appearance, '$.theme')
       AND status = 'OWNED'
  );
END;

CREATE TRIGGER theme_gate_on_update
BEFORE UPDATE OF appearance ON profile
FOR EACH ROW
WHEN NEW.appearance IS NOT NULL
 AND json_valid(NEW.appearance)
 AND json_extract(NEW.appearance, '$.theme') IN ('solar', 'mono')
BEGIN
  SELECT RAISE(ABORT, 'THEME_NOT_OWNED')
  WHERE NOT EXISTS (
    SELECT 1 FROM theme_ownership
     WHERE profile_id = NEW.id
       AND theme_id = json_extract(NEW.appearance, '$.theme')
       AND status = 'OWNED'
  );
END;

-- ---------------------------------------------------------------------------
-- F-114: launch waitlist.
-- ---------------------------------------------------------------------------
-- Before there is an account, there is a contact. Exactly one of email or
-- wallet, stored as typed (normalised by the validator), with no IP, user
-- agent or session -- the same "nothing they did not give us" rule as
-- feedback. Nothing sends email from here.
CREATE TABLE waitlist (
  id         TEXT PRIMARY KEY,
  email      TEXT,
  wallet     TEXT,
  note       TEXT,
  created_at TEXT NOT NULL,

  CHECK ((email IS NOT NULL) + (wallet IS NOT NULL) = 1)
);

-- Case-insensitive on email because Foo@x.com and foo@x.com are one inbox;
-- a wallet address is already case-sensitive base58 and unique as stored.
CREATE UNIQUE INDEX waitlist_email ON waitlist (lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX waitlist_wallet ON waitlist (wallet) WHERE wallet IS NOT NULL;
CREATE INDEX waitlist_by_created ON waitlist (created_at);
