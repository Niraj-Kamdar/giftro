-- F-064, F-065, F-072: org events, RSVPs and QR check-in.
--
-- An event belongs to exactly one org profile and is public at /events/<id>.
-- `slug` is the org's own readable name for it, unique per org, because the id
-- is what the public URL uses (a slug may be edited, a shared link may not).
--
-- Deletion policy, per FK:
--   * profile -> every event it hosts goes with it, and so does every RSVP or
--     check-in that person left anywhere. Both are meaningless without the row
--     they point at.
--   * event -> its RSVPs and check-ins go with it.
--
-- Code storage: the check-in code itself is NEVER stored. `event.checkin_code_hash`
-- is a SHA-256 of `<event id>:<code>`, and `event_checkin.code_hash` records
-- which code redeemed a check-in, so rotating a code leaves the old check-ins
-- attributable. The plaintext exists only in the response that generated it and
-- in the QR drawn from it -- which is why the console says "shown once".

CREATE TABLE event (
  id                TEXT PRIMARY KEY,
  org_profile_id    TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,

  -- The org's own name for the event, in a URL-safe form. Unique per org so
  -- the console can address one event by something readable.
  slug              TEXT NOT NULL,
  title             TEXT NOT NULL,
  description       TEXT,

  -- ISO 8601 UTC instants, not dates: an event has a start time and often an
  -- end time on the same day. Text sorts correctly because the format is fixed.
  starts_at         TEXT NOT NULL,
  ends_at           TEXT,

  location          TEXT,
  url               TEXT,
  -- NULL means unlimited. A positive integer means the GOING list is capped.
  capacity          INTEGER CHECK (capacity IS NULL OR capacity > 0),

  -- "Cancel" keeps the row (and its attendees and recap) rather than deleting
  -- it: a cancelled event is a fact people may still hold a badge for.
  status            TEXT NOT NULL DEFAULT 'SCHEDULED'
                    CHECK (status IN ('SCHEDULED', 'CANCELLED')),

  -- SHA-256 of the current check-in code. NULL until the console generates one.
  checkin_code_hash TEXT,

  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,

  UNIQUE (org_profile_id, slug)
);

CREATE INDEX event_by_org ON event (org_profile_id, starts_at DESC);
CREATE INDEX event_by_start ON event (starts_at);

-- ---------------------------------------------------------------------------
-- event_rsvp -- one person's answer to one event.
-- ---------------------------------------------------------------------------
CREATE TABLE event_rsvp (
  event_id    TEXT NOT NULL REFERENCES event(id) ON DELETE CASCADE,
  profile_id  TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  status      TEXT NOT NULL CHECK (status IN ('GOING', 'MAYBE', 'CANCELLED')),
  created_at  TEXT NOT NULL,

  -- One answer per person per event; a change of mind is an UPDATE.
  PRIMARY KEY (event_id, profile_id)
);

-- "What am I going to" from a profile.
CREATE INDEX event_rsvp_by_profile ON event_rsvp (profile_id);

-- ---------------------------------------------------------------------------
-- event_checkin -- somebody redeemed the code at the door.
-- ---------------------------------------------------------------------------
CREATE TABLE event_checkin (
  event_id      TEXT NOT NULL REFERENCES event(id) ON DELETE CASCADE,
  profile_id    TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  checked_in_at TEXT NOT NULL,
  -- The hash of the code that redeemed this check-in, for audit after a rotate.
  code_hash     TEXT NOT NULL,

  -- The "unique pair" that makes a second scan a 409 instead of a second row
  -- (and a second attendance badge).
  PRIMARY KEY (event_id, profile_id)
);

CREATE INDEX event_checkin_by_profile ON event_checkin (profile_id);
