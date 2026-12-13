-- F-007 … F-019: depth on the sheet.
--
-- Two shapes, chosen for two different reasons:
--
--   * Columns, for anything the database filters or sorts on: a quest's
--     visibility, its draft flag, its publish time, a profile's availability.
--     These are part of the query, so they cannot live inside a blob.
--   * Opaque JSON, for display-only configuration the sheet owns: free-form
--     profile sections and a quest's media card. Same reason banner_config and
--     appearance are JSON -- the parser checks only the container and a size
--     cap, and the sheet's resolver merges every field over a default, so a
--     half-written row renders the default instead of failing the page.
--
-- Everything here is optional. A profile from before this migration keeps
-- rendering exactly as it did: NULL means "not set", and every reader treats
-- it that way.

-- ---------------------------------------------------------------------------
-- profile -- F-014 (availability) and F-015 (pronouns, location, timezone).
-- ---------------------------------------------------------------------------
-- Short, free-form identity lines. They are capped in the validator, not by
-- the schema: SQLite has no length type and a CHECK on LENGTH() would just
-- duplicate a rule the API already owns.
ALTER TABLE profile ADD COLUMN pronouns TEXT;
ALTER TABLE profile ADD COLUMN location TEXT;
ALTER TABLE profile ADD COLUMN timezone TEXT;

-- A closed set, because availability is a filter-shaped fact ("who is hiring")
-- rather than a mood. The CHECK is the last line of defence; the validator
-- names the allowed values in the error.
ALTER TABLE profile ADD COLUMN availability TEXT
  CHECK (
    availability IS NULL OR availability IN (
      'OPEN_TO_COLLAB', 'OPEN_TO_WORK', 'HIRING', 'MENTORING'
    )
  );

-- F-007: free-form sections beyond quests and comms. JSON array of
-- { title, body, links: [{ label, url }], mediaUrl }, resolved by
-- lib/sheet/sections.ts.
ALTER TABLE profile ADD COLUMN sections TEXT;

-- ---------------------------------------------------------------------------
-- quest -- F-008, F-009, F-011, F-018.
-- ---------------------------------------------------------------------------
-- F-011: whether the quest appears on the public sheet at all. Separate from
-- `pinned`, which is curation of what shows first: an unlisted quest is not
-- hidden from the owner, it is simply not published. PUBLIC is the default so
-- every existing row stays visible.
ALTER TABLE quest ADD COLUMN visibility TEXT NOT NULL DEFAULT 'PUBLIC'
  CHECK (visibility IN ('PUBLIC', 'UNLISTED'));

-- F-009: a draft is excluded from every public surface regardless of
-- visibility. A scheduled quest is a draft-or-public quest with a future
-- publish_at, checked at read time -- no cron, because the only thing a cron
-- would buy is the exact second a quest appears, and a read-time check is
-- never wrong about what it serves.
ALTER TABLE quest ADD COLUMN draft INTEGER NOT NULL DEFAULT 0
  CHECK (draft IN (0, 1));
ALTER TABLE quest ADD COLUMN publish_at TEXT;

-- F-008: { imageUrl, linkUrl, repo } -- an image from R2, a link preview and
-- a repository card, all optional.
ALTER TABLE quest ADD COLUMN media TEXT;

-- F-018: the long-form body. Markdown-ish, rendered through a safe subset by
-- lib/sheet/markdown.ts -- never as raw HTML.
ALTER TABLE quest ADD COLUMN details TEXT;

-- The public read is "this profile's quests, minus drafts and unlisted ones,
-- minus anything scheduled for later". The existing quest_by_profile index
-- covers the join and the ordering; this one covers the filter.
CREATE INDEX quest_public ON quest (profile_id, draft, visibility, publish_at);
