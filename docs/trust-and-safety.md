# Trust and safety

The policy behind the moderation surface: who may have a name, what is not
allowed on a profile, what an impersonation review can decide, who gets
screened before paying, and how old you must be.

Code: `src/lib/moderation/` (pure rules), `src/lib/db/moderation.ts` (queries),
`src/lib/api/moderation.ts` (endpoints), `migrations/0014_moderation.sql` and
`migrations/0023_trust_policy.sql`. The admin UI is `/admin` → MODERATION and
TRUST, every route of it behind Cloudflare Access.

## Age policy: 13+

**Giftro is for people 13 and older.** There is no age verification: a wallet
does not carry a date of birth, and asking for one would collect more personal
data than the product needs. The policy is enforced the way the rest of the
content rules are -- by a report and a person reading it:

- `INAPPROPRIATE` is the report reason for "this profile is a child", and the
  label says so ("Sexual content, or someone under 13").
- Onboarding states the line under the final button, next to the terms and
  privacy links (`ONBOARDING_AGE_LINE` in `src/lib/moderation/policy.ts`).
- `/privacy` already says Giftro is not directed at children under 13.

What happens to a reported under-13 profile is an admin decision: the profile
can be asked to change, renamed, or -- outside this codebase, by the owner --
deleted. There is no automatic ban, because the evidence is usually a claim in a
bio and a person should judge it.

## Content rules

The same list is shown to reporters through the reason labels. It is
deliberately short and absolute; anything needing nuance is covered by
harassment or abuse.

| Rule           | Not allowed                                                            | Report as       |
| -------------- | ---------------------------------------------------------------------- | --------------- |
| Age            | A profile of somebody under 13                                         | `INAPPROPRIATE` |
| Impersonation  | Pretending to be another person, org or brand; undeclared fan accounts | `IMPERSONATION` |
| Sexual content | Sexual content, anything sexual involving minors                       | `INAPPROPRIATE` |
| Hate           | Hateful or dehumanising content, harassment of a person or group       | `HARASSMENT`    |
| Threats        | Threats of violence, doxxing                                           | `ABUSE`         |
| Spam           | Spam, scam links, an advertising-only profile                          | `SPAM`          |

## Reports

- Any signed-in wallet that owns a profile can report (`POST /api/report`),
  one open report per reporter and subject.
- Reasons are a closed enum: `SPAM`, `IMPERSONATION`, `HARASSMENT`, `ABUSE`,
  `INAPPROPRIATE`, `OTHER`.
- A report can carry up to 5 evidence links (absolute http(s) URLs, 300 chars
  each) and a note of up to 1000 characters. Links are rendered as links and
  never as HTML.
- The reporter's identity is shown to admins only. It is never part of a
  public response, and it is `SET NULL` if that profile is deleted.
- Rate limit: the `report` bucket in `src/lib/security/rateLimit.ts`.

## Impersonation review (F-130)

An `IMPERSONATION` report enters the same queue with a different decision set.
The admin also adds evidence links while reviewing
(`POST /api/admin/moderation/reports/:id/evidence`), and chooses one of:

| Outcome          | What it does                                                      | Status      |
| ---------------- | ----------------------------------------------------------------- | ----------- |
| `DISMISS`        | No impersonation. Nothing changes.                                | `DISMISSED` |
| `REQUEST_CHANGE` | Notifies the subject to change the name or bio.                   | `RESOLVED`  |
| `RENAME`         | Reclaims the handle from the impostor (see below), notifies them. | `RESOLVED`  |
| `VERIFY_REAL`    | Records that the reporter is the real account and tells them.     | `RESOLVED`  |

`VERIFY_REAL` deliberately does **not** set `profile.verified`: that mark means
an org was reviewed (F-069), and making one column mean two things is how a
"verified" badge stops being trustworthy. The outcome itself is the record.

The existing audit trail is untouched: every decision still lands in
`report.resolved_by` / `resolved_at` / `resolution` (0014), the new `outcome`
column records which of the four, and middleware still writes one
`admin_audit` row per successful non-GET admin request.

## Handle reclaim policy (F-129)

An admin can take a handle from its holder and free it. The holder is
**renamed, never deleted** -- their profile, quests, badges and mint stay.

Rules live in exactly one place: `assessReclaim` in
`src/lib/moderation/reclaim.ts`. The preview (`GET /api/admin/reclaim`) and the
action (`POST /api/admin/reclaim`) both call it; the UI never re-derives it.

**Always refused**

- An `ORG` profile. An org handle can be on badges and events; an org dispute
  goes through the org request queue, which has an explicit `releaseTo` path.
- A profile with the verified mark.
- A profile reclaimed in the last **30 days** -- the rate limit, kept in the
  `handle_reclaim` ledger rather than a KV counter, so it survives a cache loss.

**Per reason**

| Reason          | Eligible when                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `DORMANT`       | Unchanged for 365+ days, and not minted                                                                                               |
| `SQUATTING`     | Unchanged for 90+ days, no quests, and not minted                                                                                     |
| `IMPERSONATION` | An open impersonation report names it (may be minted: the metadata URL is keyed by profile id, so a rename does not orphan the asset) |

**What the action does**

1. Assesses the rules again from fresh rows. The preview is never authority.
2. Generates an alias `<handle>-r<6 hex>`, checked against every live handle
   _and_ every alias, and retries until one is free.
3. In one transaction: renames the profile (guarded by its old handle, so two
   admins produce one rename) and writes a `handle_reclaim` ledger row.
4. Notifies the renamed profile (`HANDLE_RECLAIMED`) with a link to its new
   home.

**What it deliberately does not do**

- Delete anything. `handle_reclaim.profile_id` is `SET NULL` if the profile is
  later deleted by its owner; the ledger survives.
- Write the old handle to `handle_alias`. That is the opposite of a normal
  rename: an alias would make the handle permanently unclaimable, and freeing
  it is the point. Old links to the incumbent break; links to the handle now
  reach whoever claims it next.

## Sanctions screening (F-133)

A wallet is checked against `sanctions_list` at the mint/payment boundary
(`handlePostMint`), before anything is verified or recorded.

**Provider decision.** No commercial screening provider is contracted in this
deployment -- they are per-call services with API keys, an operational purchase
rather than a code change. The seam ships with a local denylist, so swapping in
a provider later replaces the lookup inside `screenAddress`, not its callers.

**Fail closed.** If the list cannot be read, the payment is refused. A D1 blip
blocks one mint that can be retried; paying a sanctioned address is a legal
exposure that cannot be undone. This is the opposite of the rate limiter's
fail-open, and the difference is what a failure costs.

**What it is not.** It is not KYC: no identity, documents or date of birth are
collected. It is also not a chain-level block -- the donation is signed by the
user's own wallet in the browser, so the Worker can refuse to record and verify
a mint but cannot stop the transfer. It is a control at our boundary.

**Operator step: refreshing the list.** The table ships empty; designations
change and a stale committed copy would be worse than none.

1. Get the current digital-currency addresses from the source you rely on
   (OFAC's SDN list publishes them; the EU and UK consolidated lists do too).
2. Insert them with provenance, one row per address:
   ```bash
   bunx wrangler d1 execute giftro --remote --command \
     "INSERT INTO sanctions_list (address, source, reason, added_by, added_at) \
      VALUES ('<address>', 'OFAC SDN', 'Designated 2026-01-01', 'ops', datetime('now')) \
      ON CONFLICT(address) DO UPDATE SET source = excluded.source, reason = excluded.reason"
   ```
   The TRUST tab does the same for a single address, with the Access identity
   recorded as `added_by`.
3. Record when the list was last checked. Every screening writes
   `sanctions_screen` (ALLOW, DENY or ERROR), so the log shows the check ran.
4. Re-check on a schedule, and remove entries that are delisted -- an address
   stays blocked until somebody deletes it.

## Admin surfaces

Everything under `/admin` and `/api/admin` is refused unless Cloudflare Access
verified the caller (`src/middleware.ts`, failing closed when unconfigured).
The new routes are `/api/admin/reclaim`, `/api/admin/sanctions`,
`/api/admin/retention` and `/api/admin/moderation/reports/:id/evidence`; every
successful non-GET request to them is recorded in `admin_audit` by the
middleware, and the reclaim/sanctions writes add their own domain rows.
