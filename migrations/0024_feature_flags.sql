-- F-123: feature flags for staged rollouts.
--
-- A flag is a gate in code (see src/lib/flags.ts), and this table is only the
-- operator's switch for it. Nothing here can create behaviour: a row for a
-- name the running build does not know is ignored, and the absence of a row
-- means OFF. That is the default-off policy, and it is why this table has no
-- "default" column to get wrong.
--
-- `enabled` is an explicit 0/1 rather than a nullable boolean so a malformed
-- write fails at the CHECK instead of being interpreted later.
CREATE TABLE feature_flag (
  -- The flag's stable code name, e.g. 'sandbox'. Matched exactly against the
  -- registry in src/lib/flags.ts.
  name        TEXT PRIMARY KEY,
  enabled     INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  -- Free text for the operator: what this flag gates and who asked for it.
  description TEXT,
  updated_at  TEXT NOT NULL
);
