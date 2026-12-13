-- F-016: private profile analytics.
--
-- One row per unique visitor, per day, per event kind, per clicked host. The
-- visitor is a keyed hash -- HMAC(secret, ip + user agent + day) -- never the
-- IP or user agent themselves. There is deliberately no column those could be
-- stored in, which is the strongest form of the guarantee: even a bug in the
-- writer cannot persist them.
--
-- `day` is a UTC date bucket, and the UNIQUE constraint is what turns "record
-- every view" into "count this visitor once today". The writer inserts with
-- ON CONFLICT DO NOTHING, so a reload, a second tab or a bot replaying the
-- beacon cannot inflate a count, and two beacons racing still commit one row.
--
-- This is not a page-view log. It answers "how many people came, from where,
-- and what did they click" for the profile's owner, and nothing else: no path,
-- no full referrer URL, no session, no country, no fingerprint. `referrer_host`
-- and `target_host` are hostnames only -- query strings are where tokens and
-- emails leak, and a path says more about a person than a count needs.
--
-- Rows cascade with the profile: deleting a sheet deletes its analytics.

CREATE TABLE profile_analytics (
  id            INTEGER PRIMARY KEY,
  profile_id    TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('VIEW', 'LINK_CLICK')),
  day           TEXT NOT NULL,              -- UTC YYYY-MM-DD
  visitor_hash  TEXT NOT NULL,              -- HMAC hex; never reversible to an IP
  referrer_host TEXT,                      -- host only; NULL for direct/clicks
  target_host   TEXT NOT NULL DEFAULT '',   -- clicked link host; '' for views
  created_at    TEXT NOT NULL,
  UNIQUE (profile_id, kind, day, visitor_hash, target_host)
);

-- Every read is "this profile's rows, by kind, by day" -- the owner panel and
-- the totals query both. One composite index covers all of them.
CREATE INDEX profile_analytics_by_profile ON profile_analytics (profile_id, kind, day);
