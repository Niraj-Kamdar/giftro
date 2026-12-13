-- Optional contact email, for notifications and wallet recovery.
--
-- A separate table rather than a `profile.email` column, deliberately. The
-- profile row is read publicly: the sheet, search, the sitemap and OG metadata
-- all fetch it, and nearly every reader does `SELECT *` followed by a mapper.
-- A column there would appear in every one of those result sets, and one
-- careless spread into a response would publish somebody's address. A table
-- nothing public joins cannot leak that way, and it keeps the public `Profile`
-- type free of a field that must never be serialised.
--
-- Keyed by profile_id, so deleting a profile takes the address with it. The
-- only lookup is by primary key; no index is needed.
CREATE TABLE account_email (
  profile_id TEXT PRIMARY KEY REFERENCES profile(id) ON DELETE CASCADE,
  email      TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
