-- Giftro v2 initial schema: profiles and the quests they post.
--
-- Deliberately absent:
--   * Issuance (membership / attendance / awards). Those are heading on-chain as
--     batch-minted soulbound tokens, which makes them something the sheet READS
--     from a wallet rather than something this database owns. Modelling them
--     here now would be modelling the wrong shape.
--   * XP and level. Derived from quest counts at read time; storing them would
--     put a cache-invalidation problem inside the database.

-- ---------------------------------------------------------------------------
-- profile — USER and ORG share one table, and therefore ONE handle namespace,
-- so giftro.dev/niraj and giftro.dev/superteam-th cannot collide.
-- ---------------------------------------------------------------------------
CREATE TABLE profile (
  id            TEXT PRIMARY KEY,
  -- SQLite compares TEXT case-sensitively, so the API is responsible for
  -- folding and homoglyph-normalising before insert. The reserved-word list
  -- ('new', 'api', 'edit', ...) lives in application code so it can grow
  -- without a migration.
  handle        TEXT NOT NULL UNIQUE,
  kind          TEXT NOT NULL CHECK (kind IN ('USER', 'ORG')),

  display_name  TEXT NOT NULL,
  title         TEXT,                                  -- 'BUILDER' / 'REGIONAL GUILD'
  bio           TEXT,
  seed          INTEGER,                               -- deterministic avatar seed
  joined_on     TEXT NOT NULL,                         -- ISO date

  -- Display-only JSON array, written whole by the edit form and never filtered
  -- on. Promote to a child table only if search needs to query inside it.
  comms         TEXT NOT NULL DEFAULT '[]',

  -- Banner: the AnimationConfig the user authored, plus the artefacts rendered
  -- from it client-side at save time and uploaded to R2 under a content hash.
  banner_config TEXT,
  banner_url    TEXT,
  og_url        TEXT,

  -- Reserved for auth. Unused until there is an auth system; present now so
  -- adding one is an UPDATE rather than a migration over ownerless rows.
  owner_id      TEXT,

  -- Bumped on every write that changes what this profile renders. Every cache
  -- key downstream is derived from it, so invalidation is a property of the
  -- data rather than a pile of purge calls.
  rev           INTEGER NOT NULL DEFAULT 1,

  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- quest — self-posted work. Both USER and ORG profiles post these.
-- ---------------------------------------------------------------------------
CREATE TABLE quest (
  id         TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,

  type       TEXT NOT NULL CHECK (type IN ('PROJECT', 'CONTENT')),
  status     TEXT NOT NULL CHECK (status IN ('LIVE', 'SHIPPED', 'IN_PROGRESS')),

  title      TEXT NOT NULL,
  blurb      TEXT,
  stack      TEXT NOT NULL DEFAULT '[]',               -- JSON array of strings
  link       TEXT,
  -- ISO date, or NULL. NULL + IN_PROGRESS is what renders as "IN FLIGHT" —
  -- the display string is a view concern, the column stays sortable.
  dated_on   TEXT,

  -- Pinning is curation, not scoring: unpinned quests still count for XP.
  pinned     INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  sort       INTEGER NOT NULL DEFAULT 0,

  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX quest_by_profile ON quest (profile_id, pinned DESC, sort);
