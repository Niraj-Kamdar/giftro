# Moderation

Trust-and-safety surface: reports, blocks and the admin audit trail
(roadmap F-126 … F-128). All of it is backed by
`migrations/0014_moderation.sql`.

## Reports

- **Who can report.** A signed-in wallet that already owns a profile.
  `POST /api/report` takes `{ handle, reason, note? }`; the subject is looked up
  by handle and an unknown one is a 404. Reporting yourself is a 422.
- **Reasons** are a closed enum (`src/lib/moderation/report.ts`): `SPAM`,
  `IMPERSONATION`, `HARASSMENT`, `ABUSE`, `INAPPROPRIATE`, `OTHER`. The note is
  optional and capped at 1000 characters.
- **One open report per reporter and subject.** That is a partial unique index,
  not a handler check, so a double-click or a retry cannot create two. A
  reporter may file again once the earlier report is resolved or dismissed.
- **Rate limit.** `POST /api/report` is the `report` bucket (5 per minute per
  client) in the existing KV limiter.
- **Where it is filed from.** `/report?handle=<handle>`, linked from the footer
  (`SupportLinks`). The page shows the profile being reported and the form; the
  API re-reads the handle because the URL is the client's to change.
- **Deletion.** A report is deleted with its subject. If the reporter deletes
  their profile, the report survives with `reporter_profile_id = NULL` -- the
  evidence outlives the identity.

## Blocks

`block` is `(owner_profile_id, blocked_profile_id)`, one direction, with a
composite primary key and a `CHECK` against self-blocking. Blocking and
unblocking are idempotent (`POST`/`DELETE /api/block`, both taking
`{ handle }`; `GET /api/block` lists them). Controls live on `/report`.

**What blocking does today**

- Removes the blocked profile from the **blocker's** search results, and from
  the total that search reports. Anonymous visitors, and the blocked profile
  itself, are unaffected.

**What blocking deliberately does NOT do**

- It does not hide the blocker's sheet from the blocked profile, or vice
  versa: every profile page remains public, by design.
- It is not mutual and has no effect on the other person's view.
- It does not stop badges, org membership, quests, reports or any other
  interaction.
- It does not notify anyone.
- There is no notification system yet. When one exists it must read this
  table; until then search is the only surface blocking changes.

This is a visibility preference, not a privacy boundary. A full privacy model
(who may see whom) is future work, not something these columns claim.

## Admin queue and audit

- `/admin` gains a **MODERATION** tab (reports with resolve/dismiss) and an
  **AUDIT** tab.
- API (Access-gated by `src/middleware.ts`, like every `/api/admin` route):
  - `GET /api/admin/moderation/reports?status=OPEN|RESOLVED|DISMISSED`
  - `POST /api/admin/moderation/reports/:id` with
    `{ decision: 'RESOLVE' | 'DISMISS', resolution? }`
  - `GET /api/admin/moderation/audit?limit=`
- A decision is `WHERE status = 'OPEN'`: the second one is a 409
  (`ALREADY_DECIDED`) and cannot overwrite the first. `resolved_by` is the
  verified Access email from middleware (`dev` under the local bypass), never
  anything in the request body.

### Audit trail

`admin_audit` gets one row per **successful, non-GET** request under
`/api/admin`, written by middleware after the response is known:

| Column | Value |
|---|---|
| `actor` | Access identity email, `dev` locally, or NULL for a service token |
| `action` | HTTP method (`POST`, `PATCH`, `DELETE`, …) |
| `subject` | Request pathname, no query string |
| `detail` | `{"status":200}` -- the response status and nothing else |
| `created_at` | ISO timestamp |

GETs are not recorded (they change nothing), failed requests are not recorded
(a 403 is not a privileged action that took effect), and public writes such as
`POST /api/report` are not recorded (they are not admin actions). No request
body, query string or token is ever stored. A failed audit insert is logged and
swallowed: the admin action already happened and must not become a 500.
