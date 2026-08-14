-- LIVE and SHIPPED were saying the same thing.
--
-- The three statuses were meant to read as a lifecycle — in progress, then
-- shipped, then live — but nothing ever moved between the last two. A shipped
-- project is live, and a live one shipped; which word you reached for was a
-- coin flip, so the sheet showed two colours for one state and the editor made
-- you pick between synonyms. Two statuses are left: IN_PROGRESS and SHIPPED.
--
-- Existing LIVE rows become SHIPPED, which is what they already meant.
--
-- SQLite cannot alter a CHECK constraint, so the table is rebuilt. Index and
-- foreign key are recreated with it; the column list and its defaults are
-- otherwise unchanged from 0001.

UPDATE quest SET status = 'SHIPPED' WHERE status = 'LIVE';

CREATE TABLE quest_new (
  id         TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,

  type       TEXT NOT NULL CHECK (type IN ('PROJECT', 'CONTENT')),
  status     TEXT NOT NULL CHECK (status IN ('SHIPPED', 'IN_PROGRESS')),

  title      TEXT NOT NULL,
  blurb      TEXT,
  stack      TEXT NOT NULL DEFAULT '[]',
  link       TEXT,
  dated_on   TEXT,

  pinned     INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  sort       INTEGER NOT NULL DEFAULT 0,

  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO quest_new
SELECT id, profile_id, type, status, title, blurb, stack, link, dated_on,
       pinned, sort, created_at, updated_at
FROM quest;

DROP TABLE quest;

ALTER TABLE quest_new RENAME TO quest;

CREATE INDEX quest_by_profile ON quest (profile_id, pinned DESC, sort);
