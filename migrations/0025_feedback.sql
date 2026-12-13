-- F-144: what the feedback widget sends.
--
-- Deliberately the smallest useful inbox: the message, the page it came from,
-- an optional attribution to a profile and the time. No IP, no user agent, no
-- wallet, no session -- nothing the person did not type or was not already
-- looking at. profile_id is attribution ("this is about that sheet"), not
-- identity, and it is SET NULL on delete so removing a profile does not erase
-- the note somebody wrote about it.
--
-- The length checks are the API's validation restated as a last line of
-- defence: a handler bug must not be able to write a 10 MB row.
CREATE TABLE feedback (
  id         TEXT PRIMARY KEY,
  message    TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 2000),
  page       TEXT NOT NULL CHECK (length(page) BETWEEN 1 AND 300),
  profile_id TEXT REFERENCES profile(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

-- The only read so far is "newest first" in the admin/ops shell.
CREATE INDEX feedback_by_created ON feedback (created_at);
