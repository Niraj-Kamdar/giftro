-- F-036, F-045: what somebody knows, and what they asked to search again.
--
-- Skills are their own table rather than a JSON column on `profile` because
-- they are filtered on: a curated taxonomy plus free-form entries only pays off
-- if "who knows Rust" is an indexed lookup, and `profile_skill_skill` is that
-- index. The pair is the primary key, so a profile cannot list one skill twice.
--
-- `skill` is NOCASE: "React" and "react" are one skill, and the first spelling
-- written is the one stored. Slugs for the landing pages are derived in the
-- application, where they can also resolve a curated label that has no rows.
CREATE TABLE profile_skill (
  profile_id TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  skill TEXT NOT NULL COLLATE NOCASE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (profile_id, skill)
);

CREATE INDEX profile_skill_skill ON profile_skill(skill);

-- Quest tags are display-and-filter, never a join key of their own, so they
-- ride along as a JSON array the same way `stack` does.
ALTER TABLE quest ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';

-- F-045: a named search, owned by the profile that saved it. `UNIQUE` on the
-- name is what makes "save" idempotent-ish: a second save under the same name
-- is a 409 the UI can offer to overwrite, not a growing pile of duplicates.
CREATE TABLE saved_search (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  query TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'ALL',
  sort TEXT NOT NULL DEFAULT 'relevance',
  created_at TEXT NOT NULL,
  UNIQUE (profile_id, name)
);

CREATE INDEX saved_search_profile ON saved_search(profile_id, created_at DESC);

-- ── Search index rebuild ────────────────────────────────────────────────────
--
-- profile_fts was external-content over `profile`, which cannot carry a column
-- that does not exist on the content table. Skills live in profile_skill, so
-- the index is rebuilt as a regular FTS5 table that stores its own text, and
-- the triggers below are the whole sync: profile writes and skill writes both
-- re-derive the row from the current state of both tables.
--
-- Quest tags are folded in too: a builder who shipped a Rust project should be
-- findable by "rust" even if they never listed it as a profile skill.
DROP TRIGGER IF EXISTS profile_fts_insert;
DROP TRIGGER IF EXISTS profile_fts_update;
DROP TRIGGER IF EXISTS profile_fts_delete;
DROP TABLE IF EXISTS profile_fts;

CREATE VIRTUAL TABLE profile_fts USING fts5(
  handle,
  display_name,
  title,
  bio,
  skills
);

INSERT INTO profile_fts (rowid, handle, display_name, title, bio, skills)
SELECT p.rowid,
       p.handle,
       p.display_name,
       p.title,
       p.bio,
       TRIM(
         COALESCE(
           (SELECT group_concat(s.skill, ' ') FROM profile_skill s WHERE s.profile_id = p.id),
           ''
         ) || ' ' ||
         COALESCE(
           (
             SELECT group_concat(j.value, ' ')
               FROM quest q,
                    json_each(CASE WHEN json_valid(q.tags) THEN q.tags ELSE '[]' END) j
              WHERE q.profile_id = p.id
           ),
           ''
         )
       )
  FROM profile p;

-- The one reindex statement, repeated by every trigger below. A trigger body
-- cannot call a function, so the alternative is a view it could update, and
-- FTS5 rows are not updatable through a view.
--
--   DELETE FROM profile_fts WHERE rowid = (SELECT rowid FROM profile WHERE id = <pid>);
--   INSERT INTO profile_fts (...) SELECT ... FROM profile p WHERE p.id = <pid>;

CREATE TRIGGER profile_fts_insert AFTER INSERT ON profile BEGIN
  INSERT INTO profile_fts (rowid, handle, display_name, title, bio, skills)
  VALUES (new.rowid, new.handle, new.display_name, new.title, new.bio, '');
END;

CREATE TRIGGER profile_fts_update AFTER UPDATE ON profile BEGIN
  DELETE FROM profile_fts WHERE rowid = old.rowid;
  INSERT INTO profile_fts (rowid, handle, display_name, title, bio, skills)
  SELECT p.rowid,
         p.handle,
         p.display_name,
         p.title,
         p.bio,
         TRIM(
           COALESCE(
             (SELECT group_concat(s.skill, ' ') FROM profile_skill s WHERE s.profile_id = p.id),
             ''
           ) || ' ' ||
           COALESCE(
             (
               SELECT group_concat(j.value, ' ')
                 FROM quest q,
                      json_each(CASE WHEN json_valid(q.tags) THEN q.tags ELSE '[]' END) j
                WHERE q.profile_id = p.id
             ),
             ''
           )
         )
    FROM profile p
   WHERE p.id = new.id;
END;

CREATE TRIGGER profile_fts_delete AFTER DELETE ON profile BEGIN
  DELETE FROM profile_fts WHERE rowid = old.rowid;
END;

-- Skill writes re-derive the profile's row. The FTS delete/insert is by rowid,
-- which is why the profile row is looked up rather than assumed.
CREATE TRIGGER profile_skill_fts_insert AFTER INSERT ON profile_skill BEGIN
  DELETE FROM profile_fts
   WHERE rowid = (SELECT rowid FROM profile WHERE id = new.profile_id);
  INSERT INTO profile_fts (rowid, handle, display_name, title, bio, skills)
  SELECT p.rowid,
         p.handle,
         p.display_name,
         p.title,
         p.bio,
         TRIM(
           COALESCE(
             (SELECT group_concat(s.skill, ' ') FROM profile_skill s WHERE s.profile_id = p.id),
             ''
           ) || ' ' ||
           COALESCE(
             (
               SELECT group_concat(j.value, ' ')
                 FROM quest q,
                      json_each(CASE WHEN json_valid(q.tags) THEN q.tags ELSE '[]' END) j
                WHERE q.profile_id = p.id
             ),
             ''
           )
         )
    FROM profile p
   WHERE p.id = new.profile_id;
END;

CREATE TRIGGER profile_skill_fts_delete AFTER DELETE ON profile_skill BEGIN
  DELETE FROM profile_fts
   WHERE rowid = (SELECT rowid FROM profile WHERE id = old.profile_id);
  INSERT INTO profile_fts (rowid, handle, display_name, title, bio, skills)
  SELECT p.rowid,
         p.handle,
         p.display_name,
         p.title,
         p.bio,
         TRIM(
           COALESCE(
             (SELECT group_concat(s.skill, ' ') FROM profile_skill s WHERE s.profile_id = p.id),
             ''
           ) || ' ' ||
           COALESCE(
             (
               SELECT group_concat(j.value, ' ')
                 FROM quest q,
                      json_each(CASE WHEN json_valid(q.tags) THEN q.tags ELSE '[]' END) j
                WHERE q.profile_id = p.id
             ),
             ''
           )
         )
    FROM profile p
   WHERE p.id = old.profile_id;
END;

-- Quest writes move the profile's searchable tag text. The rev bump that
-- already accompanies every quest write reindexes too, but this trigger is
-- what makes the tags themselves visible, in the same transaction.
CREATE TRIGGER quest_fts_insert AFTER INSERT ON quest BEGIN
  DELETE FROM profile_fts
   WHERE rowid = (SELECT rowid FROM profile WHERE id = new.profile_id);
  INSERT INTO profile_fts (rowid, handle, display_name, title, bio, skills)
  SELECT p.rowid,
         p.handle,
         p.display_name,
         p.title,
         p.bio,
         TRIM(
           COALESCE(
             (SELECT group_concat(s.skill, ' ') FROM profile_skill s WHERE s.profile_id = p.id),
             ''
           ) || ' ' ||
           COALESCE(
             (
               SELECT group_concat(j.value, ' ')
                 FROM quest q,
                      json_each(CASE WHEN json_valid(q.tags) THEN q.tags ELSE '[]' END) j
                WHERE q.profile_id = p.id
             ),
             ''
           )
         )
    FROM profile p
   WHERE p.id = new.profile_id;
END;

CREATE TRIGGER quest_fts_update AFTER UPDATE ON quest BEGIN
  DELETE FROM profile_fts
   WHERE rowid = (SELECT rowid FROM profile WHERE id = old.profile_id);
  INSERT INTO profile_fts (rowid, handle, display_name, title, bio, skills)
  SELECT p.rowid,
         p.handle,
         p.display_name,
         p.title,
         p.bio,
         TRIM(
           COALESCE(
             (SELECT group_concat(s.skill, ' ') FROM profile_skill s WHERE s.profile_id = p.id),
             ''
           ) || ' ' ||
           COALESCE(
             (
               SELECT group_concat(j.value, ' ')
                 FROM quest q,
                      json_each(CASE WHEN json_valid(q.tags) THEN q.tags ELSE '[]' END) j
                WHERE q.profile_id = p.id
             ),
             ''
           )
         )
    FROM profile p
   WHERE p.id = old.profile_id;
END;

CREATE TRIGGER quest_fts_delete AFTER DELETE ON quest BEGIN
  DELETE FROM profile_fts
   WHERE rowid = (SELECT rowid FROM profile WHERE id = old.profile_id);
  INSERT INTO profile_fts (rowid, handle, display_name, title, bio, skills)
  SELECT p.rowid,
         p.handle,
         p.display_name,
         p.title,
         p.bio,
         TRIM(
           COALESCE(
             (SELECT group_concat(s.skill, ' ') FROM profile_skill s WHERE s.profile_id = p.id),
             ''
           ) || ' ' ||
           COALESCE(
             (
               SELECT group_concat(j.value, ' ')
                 FROM quest q,
                      json_each(CASE WHEN json_valid(q.tags) THEN q.tags ELSE '[]' END) j
                WHERE q.profile_id = p.id
             ),
             ''
           )
         )
    FROM profile p
   WHERE p.id = old.profile_id;
END;
