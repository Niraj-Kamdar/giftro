# Data retention

What Giftro keeps, where it lives, and what removes it. The periods are policy
in `src/lib/moderation/retention.ts`; the sweep that applies them is
`runRetentionSweep` in `src/lib/db/moderation.ts`, exposed as
`POST /api/admin/retention` (Access-gated) and the RETENTION panel in the admin
TRUST tab.

## The table

| Data                                                  | Where                           | Kept                               | Removed by                              |
| ----------------------------------------------------- | ------------------------------- | ---------------------------------- | --------------------------------------- |
| Profile, quests, comms, banner                        | D1 `profile`, `quest`           | Until the owner deletes it         | Owner deletion (cascades)               |
| Badge, event, org rows                                | D1                              | Until their profile/org is deleted | Cascades                                |
| On-chain mint (soulbound Core asset)                  | Solana                          | Forever                            | Nothing -- it is non-burnable by design |
| Mint record (`mint_*`, donation)                      | D1 `profile`                    | With the profile                   | Profile deletion                        |
| Profile analytics (per visitor hash, day, kind, host) | D1 `profile_analytics`          | **400 days**                       | Retention sweep                         |
| Admin audit trail                                     | D1 `admin_audit`                | **365 days**                       | Retention sweep                         |
| Notification inbox                                    | D1 `notification`               | With the profile                   | Cascade                                 |
| Notification email outbox (SENT / FAILED)             | D1 `notification_outbox`        | **90 days**                        | Retention sweep                         |
| Notification email outbox (PENDING)                   | D1 `notification_outbox`        | Until a sender delivers it         | Never swept                             |
| Expired recovery links                                | D1 `recovery_token`             | 30 days past `expires_at`          | Retention sweep                         |
| Sanctions screening log                               | D1 `sanctions_screen`           | **730 days**                       | Retention sweep                         |
| Handle reclaim ledger                                 | D1 `handle_reclaim`             | **730 days**                       | Retention sweep                         |
| Sanctions list                                        | D1 `sanctions_list`             | Until an operator removes it       | Delisting, by hand                      |
| Reports (open and decided)                            | D1 `report`                     | Until the subject is deleted       | Subject deletion (cascades)             |
| Reporter identity on a report                         | D1 `report.reporter_profile_id` | Until the reporter deletes         | `SET NULL`                              |
| Session cookie                                        | Browser + KV `SESSION`          | Cookie lifetime; KV TTL            | Expiry                                  |
| Rate-limit counters                                   | KV `SESSION`                    | One window (60s typical)           | KV TTL                                  |
| Access tokens                                         | Cloudflare Access               | Session length                     | Cloudflare                              |
| Worker logs                                           | Cloudflare                      | Platform period                    | Cloudflare                              |

## What "deleting a profile" means

Deleting a profile cascades to everything that belongs to it: quests, badges it
received, blocks, notifications, linked wallets, aliases, analytics. Two things
deliberately survive:

- **Reports about it are deleted** (a report has nothing left to moderate), but
  reports _it filed_ about others survive with `reporter_profile_id = NULL`.
  The evidence outlives the identity that filed it.
- **`admin_audit` has no foreign key at all.** It records paths and an Access
  identity, not a profile, and its whole job is to survive what it describes.
- `handle_reclaim.profile_id` and `report_id` become NULL; the ledger row that
  says a handle moved stays.

On-chain assets are not ours to delete, and the metadata endpoint is keyed by
profile id -- a deleted profile's asset keeps pointing at a 404, which is the
honest state.

## The sweep

`POST /api/admin/retention` runs one `batch` of six deletes and returns the
counts, e.g. `{"analytics": 120, "adminAudit": 3, ...}`. It is idempotent, so
running it twice deletes nothing the second time.

It is manual today: there is no scheduled trigger in this deployment, and adding
one is a `wrangler.jsonc` change plus a `scheduled` handler, both deliberately
out of this slice. The documented operational step is to run it from the admin
panel (or with an Access token) on a schedule -- monthly is plenty, since every
period is measured in months.

What it never deletes: reports and their decisions, PENDING outbox mail, the
sanctions list, profiles, or anything on Solana. A row is only swept when it is
past a period in `RETENTION_DAYS`, and that object is the single place a period
changes.

## Analytics in particular

The visitor is `HMAC(secret, ip + user agent + day)`, never the IP or user agent
themselves -- there is no column those could be stored in. The hash is salted
with `ANALYTICS_SALT` (falling back to `SESSION_SECRET` with domain separation),
so rotating the salt makes old hashes unlinkable to new ones. 400 days keeps a
year-over-year comparison possible; the sweep then removes the rows.
