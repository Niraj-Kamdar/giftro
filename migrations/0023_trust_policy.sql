-- F-129, F-130, F-133, F-134, F-135: the trust and safety policy.
--
-- Five pieces, one file because they are one policy surface:
--
--   * handle_reclaim  -- the ledger of handles taken from an incumbent (F-129).
--   * report.outcome / report.evidence
--                     -- the impersonation review's answer and its links (F-130).
--   * sanctions_list / sanctions_screen
--                     -- the denylist and what it decided (F-133).
--   * notification    -- rebuilt to add the two trust kinds (F-129/F-130).
--   * (F-134 and F-135 are policy and a sweep, not schema: docs plus the
--      queries the sweep runs over the rows these tables already have.)
--
-- The age policy and the content rules need no table: they are constants in
-- `src/lib/moderation/policy.ts`, and the reason enum they map onto already
-- exists in 0014.
--
-- Deletion policy, per new table:
--   * handle_reclaim.profile_id is SET NULL: the record that a handle was
--     reclaimed must outlive the profile it describes, exactly like a report.
--   * handle_reclaim.report_id is SET NULL for the same reason.
--   * sanctions_list is the operator's list, not a person's data: it has no FK.
--   * sanctions_screen has no FK either -- it is a log of decisions, and a
--     deleted profile must not erase the record that its payment was screened.

-- ---------------------------------------------------------------------------
-- handle_reclaim -- F-129: one row per handle taken away, and where it went.
-- ---------------------------------------------------------------------------
-- The incumbent is renamed, never deleted. `handle` is the one that was freed
-- and `new_handle` is the generated alias the incumbent now lives at.
--
-- This ledger is also the rate limit: eligibility counts rows for the profile
-- inside the cooldown window, so a second reclaim of the same account is
-- refused from the data rather than from a KV counter that could be lost.
CREATE TABLE handle_reclaim (
  id          TEXT PRIMARY KEY,
  -- The handle that was freed. Free text, not a FK: after the rename no
  -- profile holds it, and a later profile may claim it.
  handle      TEXT NOT NULL,
  profile_id  TEXT REFERENCES profile(id) ON DELETE SET NULL,
  -- Where the incumbent was moved to. Generated, never chosen by them.
  new_handle  TEXT NOT NULL,
  reason      TEXT NOT NULL CHECK (reason IN ('DORMANT', 'SQUATTING', 'IMPERSONATION')),
  -- The impersonation report that justified it, when there was one (F-130).
  report_id   TEXT REFERENCES report(id) ON DELETE SET NULL,
  note        TEXT,
  -- The Access identity that did it ('dev' locally). No FK: admins are not
  -- profiles, the same choice 0014's report.resolved_by makes.
  actor       TEXT,
  created_at  TEXT NOT NULL
);

-- The cooldown check: "this profile, recently".
CREATE INDEX handle_reclaim_by_profile ON handle_reclaim (profile_id, created_at DESC);
-- The history of one handle, which may have had several holders.
CREATE INDEX handle_reclaim_by_handle ON handle_reclaim (handle, created_at DESC);

-- ---------------------------------------------------------------------------
-- report -- F-130: the impersonation outcome and evidence links.
-- ---------------------------------------------------------------------------
-- `outcome` is only set on an IMPERSONATION report, and only by the four
-- outcomes in `src/lib/moderation/report.ts`. The CHECK is the schema's half;
-- "required for IMPERSONATION, forbidden otherwise" is the handler's, because
-- it depends on the row's reason.
ALTER TABLE report ADD COLUMN outcome TEXT
  CHECK (outcome IN ('DISMISS', 'REQUEST_CHANGE', 'RENAME', 'VERIFY_REAL'));

-- A JSON array of absolute http(s) URLs, capped by the API (5 x 300 chars).
-- JSON in one column for the same reason profile.comms is: it is displayed
-- whole and never filtered on.
ALTER TABLE report ADD COLUMN evidence TEXT;

-- The impersonation queue's read: open reports of one reason for one subject.
CREATE INDEX report_open_impersonation
  ON report (subject_profile_id)
  WHERE status = 'OPEN' AND reason = 'IMPERSONATION';

-- ---------------------------------------------------------------------------
-- sanctions_list -- F-133: addresses we will not transact with.
-- ---------------------------------------------------------------------------
-- Operator-maintained from public designations (OFAC SDN and equivalents).
-- Empty in the repository on purpose: designations change, and a stale
-- committed copy is worse than an empty list with a documented refresh step.
--
-- `source` is what an admin needs to judge a hit ("OFAC SDN", "MANUAL"), and
-- what the screening log records as the match. No expiry column: a designation
-- is removed deliberately, by an admin, with the audit trail that implies.
CREATE TABLE sanctions_list (
  address  TEXT PRIMARY KEY,
  source   TEXT NOT NULL,
  reason   TEXT,
  -- Access identity that added it, or 'seed' for an operator's SQL import.
  added_by TEXT,
  added_at TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- sanctions_screen -- F-133: what the boundary decided, and when.
-- ---------------------------------------------------------------------------
-- One row per screening, allowed or not. ALLOW is recorded too: "we checked
-- and it was clean" is the only way to show the check ran at all, and an
-- allow-only-on-hit log would be indistinguishable from a broken hook.
--
-- The address is stored as presented (base58, case preserved). It is a wallet,
-- not a person, and the retention sweep bounds how long it lives.
CREATE TABLE sanctions_screen (
  id             INTEGER PRIMARY KEY,
  address        TEXT NOT NULL,
  decision       TEXT NOT NULL CHECK (decision IN ('ALLOW', 'DENY', 'ERROR')),
  matched_source TEXT,
  created_at     TEXT NOT NULL
);

CREATE INDEX sanctions_screen_by_created ON sanctions_screen (created_at);

-- ---------------------------------------------------------------------------
-- notification -- F-129/F-130: two more kinds, so the incumbent can be told.
-- ---------------------------------------------------------------------------
-- SQLite cannot alter a CHECK constraint, so this is the standard rebuild.
-- 0013's shape, columns and indexes are reproduced exactly; only the kind list
-- grows.
--
-- notification_outbox.notification_id references this table with ON DELETE
-- SET NULL. Dropping the old table would therefore null every outbox link, so
-- the links are copied aside first and restored after the rename. (If a future
-- migration environment runs with foreign keys off, the copy is a no-op
-- restore and nothing is lost.)
CREATE TABLE notification_new (
  id         TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN (
               'BADGE_ISSUED',
               'BADGE_CLAIMED',
               'ORG_REQUEST_APPROVED',
               'ORG_REQUEST_REJECTED',
               'PROFILE_MINTED',
               -- F-129: your handle was taken from you, and where you live now.
               'HANDLE_RECLAIMED',
               -- F-130: an impersonation review asked you to change, or
               -- confirmed you are the real account.
               'IMPERSONATION_REVIEW'
             )),
  title      TEXT NOT NULL,
  body       TEXT,
  href       TEXT,
  read_at    TEXT,
  created_at TEXT NOT NULL
);

INSERT INTO notification_new SELECT * FROM notification;

CREATE TABLE notification_outbox_link AS
  SELECT id, notification_id FROM notification_outbox WHERE notification_id IS NOT NULL;

DROP TABLE notification;

ALTER TABLE notification_new RENAME TO notification;

UPDATE notification_outbox
   SET notification_id = (
     SELECT l.notification_id FROM notification_outbox_link l
      WHERE l.id = notification_outbox.id
   )
 WHERE id IN (SELECT id FROM notification_outbox_link);

DROP TABLE notification_outbox_link;

CREATE INDEX notification_by_profile
  ON notification (profile_id, created_at DESC, id DESC);

CREATE INDEX notification_unread_by_profile
  ON notification (profile_id, created_at DESC)
  WHERE read_at IS NULL;
