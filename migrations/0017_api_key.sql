-- F-115 … F-118, F-122, F-125: API keys, webhooks and the delivery outbox.
--
-- Three tables, one purpose each:
--   * api_key          -- a bearer credential for the public /api/v1 surface.
--   * webhook          -- where a profile's events are pushed, and the HMAC key.
--   * webhook_delivery -- the outbox: one row per (event, webhook) to deliver.
--
-- Deletion policy, per FK:
--   * Everything cascades from profile: a key or a webhook belongs to exactly
--     one profile and means nothing without it.
--   * webhook_delivery cascades from its webhook. A delivery has no reader
--     once the subscription is gone.
--
-- The key itself is NEVER stored. `secret_hash` is a SHA-256 of the whole
-- presented key and `prefix` is the public half used for the lookup; the key is
-- shown to its creator once and cannot be recovered from this table.

-- ---------------------------------------------------------------------------
-- api_key -- one bearer credential.
-- ---------------------------------------------------------------------------
CREATE TABLE api_key (
  id           TEXT PRIMARY KEY,
  profile_id   TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,

  -- Human label ("CI", "partner dashboard"). Unique per profile so two keys
  -- are distinguishable in the list; the API turns a duplicate into 409.
  name         TEXT NOT NULL,

  -- The public lookup half, 12 hex chars. Not a secret on its own: knowing it
  -- buys nothing without the 32-byte secret half, which is only ever hashed.
  prefix       TEXT NOT NULL,

  -- Hex SHA-256 of the full key with a domain separator. Compared in constant
  -- time against the hash of whatever the request presented.
  secret_hash  TEXT NOT NULL,

  -- Space-separated scope names, OAuth style ("profiles:read search:read").
  -- A TEXT column rather than a join table: scopes are a short, ordered set
  -- that is always read whole with the key and never queried across keys.
  scopes       TEXT NOT NULL DEFAULT '',

  -- Written on use, but at most once a minute per key (see touchApiKeyLastUsed),
  -- so a hot key does not turn every read into a write.
  last_used_at TEXT,

  created_at   TEXT NOT NULL,
  -- Soft revocation. A revoked row stays so the list can show what happened,
  -- and every auth check refuses when this is set.
  revoked_at   TEXT
);

-- Two ACTIVE keys called "CI" on one profile are indistinguishable in the
-- list, and revoking the wrong one is not undoable. Partial, so revoking a key
-- frees its name for a replacement. The API answers 409.
CREATE UNIQUE INDEX api_key_name_active
  ON api_key (profile_id, name)
  WHERE revoked_at IS NULL;

-- The auth lookup: prefix in, one row out. UNIQUE because two rows sharing a
-- prefix would make which key authenticated ambiguous.
CREATE UNIQUE INDEX api_key_by_prefix ON api_key (prefix);
CREATE INDEX api_key_by_profile ON api_key (profile_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- webhook -- one subscription.
-- ---------------------------------------------------------------------------
CREATE TABLE webhook (
  id         TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE,

  -- The endpoint. Validated by the API (http(s), no loopback), capped there.
  url        TEXT NOT NULL,

  -- The HMAC-SHA256 signing secret. Unlike an API key this has to be
  -- recoverable to sign with, so it is stored as issued. It is returned once
  -- at creation and never by a list or a delivery.
  secret     TEXT NOT NULL,

  -- JSON array of subscribed event names ("badge.issued", ...). JSON rather
  -- than a join table because a subscription is read whole, as one value.
  events     TEXT NOT NULL,

  active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE INDEX webhook_by_profile ON webhook (profile_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- webhook_delivery -- the outbox.
-- ---------------------------------------------------------------------------
-- Rows are written in the same request as the event that caused them and
-- drained afterwards (waitUntil in production, inline in tests). A delivery is
-- attempted until it succeeds or attempts reaches the cap, after which it is
-- FAILED and kept for inspection.
CREATE TABLE webhook_delivery (
  id           INTEGER PRIMARY KEY,
  webhook_id   TEXT NOT NULL REFERENCES webhook(id) ON DELETE CASCADE,

  event        TEXT NOT NULL,
  -- The exact JSON body that is POSTed and signed. Stored rather than rebuilt
  -- at delivery time: the signature must cover the bytes the receiver gets.
  payload      TEXT NOT NULL,

  status       TEXT NOT NULL DEFAULT 'PENDING'
                 CHECK (status IN ('PENDING', 'DELIVERED', 'FAILED')),
  attempts     INTEGER NOT NULL DEFAULT 0,
  -- "HTTP 500" or "NETWORK". Never a response body, a URL or a secret.
  last_error   TEXT,

  created_at   TEXT NOT NULL,
  delivered_at TEXT
);

-- The drain's read: pending work, oldest first.
CREATE INDEX webhook_delivery_pending ON webhook_delivery (status, created_at);
CREATE INDEX webhook_delivery_by_webhook ON webhook_delivery (webhook_id, created_at DESC);
