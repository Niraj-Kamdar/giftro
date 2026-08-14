-- Org sheets stop being self-serve.
--
-- A person claims a handle and gets a sheet. An organisation asks, and a human
-- decides — because "SUPERTEAM THAILAND" is a claim about someone else, and the
-- only thing that can check it is a person who knows whether it is true.
--
-- Two shapes here are deliberate and easy to get wrong:
--
--   * `handle` is NOT unique and is NOT checked against profile. A handle
--     already claimed by an individual is exactly the case worth reviewing:
--     the request is the paper trail for taking it back off an impersonator and
--     giving it to the org. Refusing the request would throw away the report.
--
--   * `payload` is the whole profile the requester authored — the same JSON the
--     public POST /api/profile would have taken. Approval replays it, so an
--     approved org arrives with its identity and banner already built rather
--     than as an empty shell somebody has to go and fill in. It is validated at
--     request time, not at approval time, so a decision cannot fail on a field.

CREATE TABLE org_request (
  id           TEXT PRIMARY KEY,

  -- Normalised the same way a claim is, so the admin sees the handle that would
  -- actually be created and a conflict is a plain string comparison.
  handle       TEXT NOT NULL,

  -- How the admin gets back to whoever asked. Free text on purpose: it is an
  -- email now, and it is a Telegram or an X handle just as often.
  contact      TEXT NOT NULL,
  -- The case for the org, in the requester's words.
  note         TEXT,

  -- ProfileCreate as JSON. Opaque here for the same reason banner_config is:
  -- its shape belongs to the validation layer, which is the only thing that
  -- ever writes or reads it.
  payload      TEXT NOT NULL,

  status       TEXT NOT NULL DEFAULT 'PENDING'
               CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),

  -- Set together when a decision lands. `decision_note` is the admin's reason,
  -- kept because a rejection someone asks about later is worth being able to
  -- answer.
  decided_at    TEXT,
  decision_note TEXT,

  -- The profile approval created. NULL until then, and NULL again if that
  -- profile is later deleted — a decided request stays decided either way.
  profile_id   TEXT REFERENCES profile(id) ON DELETE SET NULL,

  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

-- The queue is "pending, oldest first"; everything else is a rare read.
CREATE INDEX org_request_by_status ON org_request (status, created_at);
