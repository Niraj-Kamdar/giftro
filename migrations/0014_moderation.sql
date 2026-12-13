-- F-126 … F-128: trust and safety.
--
-- Three tables, one purpose each:
--   * report      -- somebody says a profile is a problem, and an admin answers.
--   * block       -- one profile does not want to see another. Not a privacy model.
--   * admin_audit -- what was done through the Access-gated admin surface.
--
-- Deletion policy, per FK:
--   * A report's SUBJECT cascades: a report about a profile that no longer
--     exists has nothing left to moderate. The REPORTER is SET NULL, because a
--     reporter deleting their own profile must not erase the evidence.
--   * block cascades from either end: it is a preference between two living
--     profiles and means nothing once either is gone.
--   * admin_audit has no FK at all. It records paths and an Access identity,
--     and its whole job is to survive whatever it describes.

-- ---------------------------------------------------------------------------
-- report -- one person's account of a problem, and its disposition.
-- ---------------------------------------------------------------------------
CREATE TABLE report (
  id                  TEXT PRIMARY KEY,
  subject_profile_id  TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  -- NULL once the reporter deletes their profile (SET NULL), never at creation:
  -- POST /api/report requires a session and an owned profile.
  reporter_profile_id TEXT REFERENCES profile(id) ON DELETE SET NULL,

  reason              TEXT NOT NULL CHECK (reason IN (
                        'SPAM',
                        'IMPERSONATION',
                        'HARASSMENT',
                        'ABUSE',
                        'INAPPROPRIATE',
                        'OTHER'
                      )),
  -- Free text from the reporter. Capped by the API (1000 chars), not here.
  note                TEXT,

  status              TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN (
                        'OPEN',
                        'RESOLVED',
                        'DISMISSED'
                      )),
  created_at          TEXT NOT NULL,
  -- A decision is both fields or neither; the CHECK below says so.
  resolved_at         TEXT,
  -- The Access identity (email) that decided it, or 'dev' locally. No FK:
  -- admins are not profiles.
  resolved_by         TEXT,
  resolution          TEXT,

  CHECK ((status = 'OPEN') = (resolved_at IS NULL))
);

-- "One open report per reporter+subject" is this index, not a handler check:
-- a double-click or a retry races otherwise. Partial, so a reporter may file
-- again once the earlier report is resolved or dismissed, and excluding NULL
-- reporters because SQLite treats NULLs as distinct anyway (and a deleted
-- reporter is not a reporter).
CREATE UNIQUE INDEX report_one_open_per_reporter
  ON report (subject_profile_id, reporter_profile_id)
  WHERE status = 'OPEN' AND reporter_profile_id IS NOT NULL;

-- The admin queue's read: open first, oldest first.
CREATE INDEX report_by_status ON report (status, created_at);
-- "Everything ever filed about this profile", for a future profile view.
CREATE INDEX report_by_subject ON report (subject_profile_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- block -- owner does not want to see blocked. One direction, by design.
-- ---------------------------------------------------------------------------
-- What it does today: removes the blocked profile from the owner's search
-- results. What it deliberately does NOT do: hide the owner's sheet from the
-- blocked profile, stop either from viewing the other's public page, prevent
-- badges or org interactions, or notify anybody. There is no notification
-- system yet; when there is one it must read this table. This is a visibility
-- preference, not a privacy boundary.
CREATE TABLE block (
  owner_profile_id   TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  blocked_profile_id TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  created_at         TEXT NOT NULL,

  -- The UNIQUE pair, plus a natural key for "did I block them" lookups.
  PRIMARY KEY (owner_profile_id, blocked_profile_id),
  -- Blocking yourself would hide your own sheet from your own search.
  CHECK (owner_profile_id != blocked_profile_id)
);

-- "Who blocked me" is a reverse lookup the future notification/visibility work
-- will need; without it that is a full scan of every block row.
CREATE INDEX block_by_blocked ON block (blocked_profile_id);

-- ---------------------------------------------------------------------------
-- admin_audit -- every successful write through /api/admin, recorded once.
-- ---------------------------------------------------------------------------
-- Written by middleware (src/middleware.ts) after the response, never by the
-- handlers: a handler that forgets is a gap in the log, while middleware sees
-- every admin route that exists now or later. GETs are not recorded -- they
-- change nothing -- and neither are public writes, which are not privileged.
--
-- Deliberately stores no request body, no query string and no token: only the
-- path, the method, the status, and who Access said was asking.
CREATE TABLE admin_audit (
  id         INTEGER PRIMARY KEY,
  -- Access identity email; 'dev' under the local dev bypass; NULL for a
  -- service token, which has no email.
  actor      TEXT,
  -- The HTTP method (POST / PATCH / DELETE / ...).
  action     TEXT NOT NULL,
  -- The request pathname, with no query string.
  subject    TEXT,
  -- Small JSON about the response, e.g. {"status":200}. Never the body.
  detail     TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX admin_audit_by_created ON admin_audit (created_at DESC, id DESC);
