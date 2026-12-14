-- F-146 / F-035 / F-049 / F-110: a real sender, verified addresses, newsletter.
--
-- Three things land together because they are one story: the outbox finally has
-- something that can deliver it, an address can finally be PROVEN rather than
-- merely typed, and the newsletter is the first thing that mails strangers.
--
-- Nothing here stores an address twice. `notification_outbox` and
-- `newsletter_outbox` carry profile/subscriber ids and the sender joins the
-- address at delivery time, exactly as 0013 argued for the notification half.

-- ---------------------------------------------------------------------------
-- account_email -- proof of control.
-- ---------------------------------------------------------------------------
-- NULL means "typed by the owner, never proven". A recovery link is the one
-- thing that proves it: it was delivered to the inbox, so whoever spent it read
-- that inbox. Set only by `markAccountEmailVerified`, and reset whenever the
-- address itself changes.
ALTER TABLE account_email ADD COLUMN verified_at TEXT;

-- ---------------------------------------------------------------------------
-- notification_outbox -- delivery bookkeeping and why a row exists.
-- ---------------------------------------------------------------------------
-- `purpose` separates the two kinds of mail that share this queue:
--   NOTIFICATION -- an event notice; only ever sent to a VERIFIED address.
--   RECOVERY     -- the magic link itself, which is how an address becomes
--                   verified, so it is the one kind allowed to be unverified.
-- DEFAULT NOTIFICATION is the safe reading of rows written before this column.
ALTER TABLE notification_outbox ADD COLUMN purpose TEXT NOT NULL DEFAULT 'NOTIFICATION';

-- Retry state. `attempts` counts failures (not reads), `next_attempt_at` is the
-- backoff gate, and `last_error` is a fixed reason code -- never a provider
-- message, which can quote the recipient or the body. `sent_at` is when it left.
ALTER TABLE notification_outbox ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notification_outbox ADD COLUMN last_error TEXT;
ALTER TABLE notification_outbox ADD COLUMN next_attempt_at TEXT;
ALTER TABLE notification_outbox ADD COLUMN sent_at TEXT;

-- ---------------------------------------------------------------------------
-- recovery_token -- which address a link was mailed to.
-- ---------------------------------------------------------------------------
-- The SHA-256 of the address as it stood when the link was requested. Spending
-- the link marks THAT address verified, so an address changed in between is
-- never verified by an old link. Nullable because pre-existing rows have it.
ALTER TABLE recovery_token ADD COLUMN email_hash TEXT;

-- ---------------------------------------------------------------------------
-- newsletter_subscriber -- double opt-in, by construction.
-- ---------------------------------------------------------------------------
-- A row is PENDING from the moment somebody types an address until they click
-- the link mailed to it; only CONFIRMED is ever mailed an issue. The address is
-- unique so re-subscribing updates one row instead of growing a list of aliases.
--
-- `confirm_token_hash` is a hash for the same reason a recovery token is: the
-- link is a bearer credential and a database read must not produce a working
-- one. It is cleared when spent, so replay matches nothing.
--
-- `unsubscribe_token` is the exception, stored as-is: it has to stay usable for
-- every future issue (a hash cannot be re-derived), and it grants exactly one
-- thing -- leaving the list. It is never read into a public response.
CREATE TABLE newsletter_subscriber (
  id                 TEXT PRIMARY KEY,
  email              TEXT NOT NULL UNIQUE,
  status             TEXT NOT NULL DEFAULT 'PENDING'
                     CHECK (status IN ('PENDING', 'CONFIRMED', 'UNSUBSCRIBED')),
  confirm_token_hash TEXT,
  confirm_expires_at TEXT,
  unsubscribe_token  TEXT NOT NULL,
  created_at         TEXT NOT NULL,
  confirmed_at       TEXT,
  unsubscribed_at    TEXT
);

-- The two reads that exist: the audience (status) and the confirm lookup.
CREATE INDEX newsletter_subscriber_status ON newsletter_subscriber (status, created_at);
CREATE INDEX newsletter_subscriber_confirm ON newsletter_subscriber (confirm_token_hash)
  WHERE confirm_token_hash IS NOT NULL;

-- ---------------------------------------------------------------------------
-- newsletter_issue -- what an admin composed, kept once.
-- ---------------------------------------------------------------------------
-- The body here has no unsubscribe link: that is per subscriber, added when the
-- issue is fanned out into the outbox. `created_by` is the Access identity.
CREATE TABLE newsletter_issue (
  id         TEXT PRIMARY KEY,
  subject    TEXT NOT NULL,
  body       TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- newsletter_outbox -- one row per recipient, same delivery contract as 0013.
-- ---------------------------------------------------------------------------
-- `purpose` is CONFIRMATION or ISSUE, and the drain re-checks the subscriber's
-- status before sending either: a confirmation only goes to a PENDING row, an
-- issue only to a CONFIRMED one. So an unsubscribe between compose and send
-- silently drops the mail instead of trusting a stale snapshot.
--
-- `body` is the rendered message, unsubscribe link included; `subscriber_id`
-- is joined for the address, never copied.
CREATE TABLE newsletter_outbox (
  id              TEXT PRIMARY KEY,
  subscriber_id   TEXT NOT NULL REFERENCES newsletter_subscriber(id) ON DELETE CASCADE,
  issue_id        TEXT REFERENCES newsletter_issue(id) ON DELETE SET NULL,
  purpose         TEXT NOT NULL DEFAULT 'ISSUE'
                  CHECK (purpose IN ('CONFIRMATION', 'ISSUE')),
  subject         TEXT NOT NULL,
  body            TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'PENDING'
                  CHECK (status IN ('PENDING', 'SENT', 'FAILED')),
  attempts        INTEGER NOT NULL DEFAULT 0,
  last_error      TEXT,
  next_attempt_at TEXT,
  created_at      TEXT NOT NULL,
  sent_at         TEXT
);

CREATE INDEX newsletter_outbox_pending ON newsletter_outbox (status, created_at)
  WHERE status = 'PENDING';
CREATE INDEX newsletter_outbox_by_subscriber ON newsletter_outbox (subscriber_id, created_at DESC);
