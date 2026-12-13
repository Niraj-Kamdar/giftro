-- F-145 / F-146: notifications.
--
-- In-app first: a notification is a small, addressed record -- who it is for,
-- what happened, and where to read more -- rendered by the bell in the app
-- header. Nothing here is public: every read is scoped to the profile that
-- owns it, and the address row it may mail is never copied out of
-- `account_email` (0009), whose privacy shape this deliberately reuses.
--
-- The email half is a durable OUTBOX, not a sender. No email provider is bound
-- in this deployment, so a row is written with status PENDING and stays there
-- until something outside this slice delivers it. There is no `email` column on
-- purpose: the address lives in `account_email` keyed by profile id, and a
-- sender joins it at delivery time. Copying it here would create a second,
-- unowned copy that outlives the person clearing their address.

-- ---------------------------------------------------------------------------
-- notification -- one event, one profile, read once.
-- ---------------------------------------------------------------------------
CREATE TABLE notification (
  id         TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,

  -- The event, not the copy. Rendered text is stored too, because a
  -- notification is a message about something that already happened and must
  -- not change if the badge or org it names is later renamed.
  kind       TEXT NOT NULL CHECK (kind IN (
               'BADGE_ISSUED',
               'BADGE_CLAIMED',
               'ORG_REQUEST_APPROVED',
               'ORG_REQUEST_REJECTED',
               'PROFILE_MINTED'
             )),
  title      TEXT NOT NULL,
  body       TEXT,
  href       TEXT,

  -- NULL means unread. A timestamp rather than a flag, so "when" survives.
  read_at    TEXT,
  created_at TEXT NOT NULL
);

-- The inbox: newest first, one profile. id breaks ties so pagination is stable
-- when two events share a millisecond.
CREATE INDEX notification_by_profile
  ON notification (profile_id, created_at DESC, id DESC);

-- The bell's count. Partial, because unread is the only subset ever counted
-- and it stays tiny once people read their inbox.
CREATE INDEX notification_unread_by_profile
  ON notification (profile_id, created_at DESC)
  WHERE read_at IS NULL;

-- ---------------------------------------------------------------------------
-- notification_preference -- per profile, defaulted rather than required.
-- ---------------------------------------------------------------------------
-- No row means the defaults: in-app on, email off. Email is opt-in because it
-- needs an address the person chose to give, and it is the one that leaves
-- the site.
CREATE TABLE notification_preference (
  profile_id TEXT PRIMARY KEY REFERENCES profile(id) ON DELETE CASCADE,
  in_app     INTEGER NOT NULL DEFAULT 1 CHECK (in_app IN (0, 1)),
  email      INTEGER NOT NULL DEFAULT 0 CHECK (email IN (0, 1)),
  updated_at TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- notification_outbox -- F-146's durable half.
-- ---------------------------------------------------------------------------
-- Written when an event happens and the profile has email on AND an address,
-- so a later sender has an ordered, replayable queue. `notification_id` is for
-- tracing an email back to the inbox row it mirrors; it is SET NULL rather
-- than CASCADE because the email's own copy of subject/body is what a sender
-- needs, and an inbox cleanup must not silently delete queued mail.
CREATE TABLE notification_outbox (
  id              TEXT PRIMARY KEY,
  profile_id      TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,
  notification_id TEXT REFERENCES notification(id) ON DELETE SET NULL,

  subject         TEXT NOT NULL,
  body            TEXT NOT NULL,

  status          TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENT', 'FAILED')),
  created_at      TEXT NOT NULL
);

-- The sender's read: oldest pending first. Partial, so the queue index does
-- not grow with everything ever delivered.
CREATE INDEX notification_outbox_pending
  ON notification_outbox (status, created_at)
  WHERE status = 'PENDING';

CREATE INDEX notification_outbox_by_profile
  ON notification_outbox (profile_id, created_at DESC);
