-- F-041 … F-074: the access paths for org depth.
--
-- No new tables and no new columns. Every feature in this slice reads rows the
-- product already writes -- badge_template, badge, org_member, event_checkin,
-- profile_analytics -- or the two optional profile fields migration 0022
-- added (availability, location). What was missing was the way in.
--
-- A `badge_template.category` column was considered for F-068 (collections and
-- grouping) and rejected: kind and issuer already partition the data into the
-- two groupings the page shows, a category nobody can set from the console
-- would be a column holding one value, and inventing it would drift from the
-- kind taxonomy the Aura maths is defined on.

-- F-052: "open to work / hiring" is a filter over a closed set, and the column
-- is NULL on almost every row, so a partial index stays tiny while making the
-- filter a lookup instead of a scan.
CREATE INDEX profile_by_availability ON profile (availability)
  WHERE availability IS NOT NULL;

-- F-053: the city directory groups on the normalized key, so the index is on
-- exactly that expression. SQLite only uses an expression index when the query
-- repeats the expression verbatim, which is why every location read goes
-- through `normalizeLocation`'s `lower(trim(...))` spelling and never a LIKE.
CREATE INDEX profile_by_location ON profile (lower(trim(location)))
  WHERE location IS NOT NULL;

-- F-048, F-068: grouping templates by kind is the badge directory's first
-- section. The issuer index from 0011 already covers the org grouping.
CREATE INDEX badge_template_by_kind ON badge_template (kind);
