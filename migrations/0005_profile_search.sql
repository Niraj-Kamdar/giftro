-- Full-text search over the fields worth finding a profile by.
--
-- `tsvector` with GIN/GiST is PostgreSQL. D1 is SQLite, so the equivalent is
-- FTS5, SQLite's own full-text module.
--
-- `profile_fts` is external-content: it stores no text of its own, only the
-- inverted index, and defers to `profile` — keyed by `profile`'s own implicit
-- rowid — for the actual columns. That means no duplicated row data, but it
-- also means nothing keeps the index in sync automatically. The three
-- triggers below are that sync; without them this table would only ever
-- reflect however things looked at migration time.

CREATE VIRTUAL TABLE profile_fts USING fts5(
  handle,
  display_name,
  title,
  bio,
  content = 'profile'
);

INSERT INTO profile_fts (rowid, handle, display_name, title, bio)
SELECT rowid, handle, display_name, title, bio FROM profile;

CREATE TRIGGER profile_fts_insert AFTER INSERT ON profile BEGIN
  INSERT INTO profile_fts (rowid, handle, display_name, title, bio)
  VALUES (new.rowid, new.handle, new.display_name, new.title, new.bio);
END;

CREATE TRIGGER profile_fts_update AFTER UPDATE ON profile BEGIN
  INSERT INTO profile_fts (profile_fts, rowid, handle, display_name, title, bio)
  VALUES ('delete', old.rowid, old.handle, old.display_name, old.title, old.bio);
  INSERT INTO profile_fts (rowid, handle, display_name, title, bio)
  VALUES (new.rowid, new.handle, new.display_name, new.title, new.bio);
END;

CREATE TRIGGER profile_fts_delete AFTER DELETE ON profile BEGIN
  INSERT INTO profile_fts (profile_fts, rowid, handle, display_name, title, bio)
  VALUES ('delete', old.rowid, old.handle, old.display_name, old.title, old.bio);
END;
