-- F-112: an application from the public /partners page.
--
-- The same rule as feedback and the waitlist: store what the person typed and
-- nothing else. No IP, no user agent, no wallet, no session. `status` exists so
-- an admin can tell an unanswered application from a handled one without a
-- second table; the note and the decision stay out of this row for now.
--
-- The length checks restate the API's validation as a last line of defence: a
-- handler bug must not be able to write a 10 MB row.
CREATE TABLE partner_request (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  contact    TEXT NOT NULL CHECK (length(contact) BETWEEN 1 AND 200),
  link       TEXT CHECK (link IS NULL OR length(link) BETWEEN 1 AND 300),
  about      TEXT NOT NULL CHECK (length(about) BETWEEN 1 AND 1000),
  status     TEXT NOT NULL DEFAULT 'PENDING'
             CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  created_at TEXT NOT NULL
);

-- The admin list is "newest first", the only read there is.
CREATE INDEX partner_request_by_created ON partner_request (created_at);
