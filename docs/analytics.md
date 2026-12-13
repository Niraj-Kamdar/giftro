# Profile analytics (F-016)

Private, aggregate numbers for the owner of a sheet: views by day, where views
came from, and which links were clicked. Nothing about it is public, and none
of the stored rows identify a person.

## What is stored

One table, `profile_analytics` (migration `0010_profile_analytics.sql`):

| Column | Meaning |
|---|---|
| `profile_id` | The sheet the event belongs to. Cascades on delete. |
| `kind` | `VIEW` or `LINK_CLICK`. |
| `day` | UTC date bucket, `YYYY-MM-DD`. |
| `visitor_hash` | `HMAC(secret, ip \n user-agent \n day)`, hex. Not reversible without the secret. |
| `referrer_host` | Hostname of where a view came from. `NULL` for direct and clicks. |
| `target_host` | Hostname of the clicked link. `''` for views. |
| `created_at` | When the row was written. |

There is deliberately **no column** for an IP address, a user agent, a path, a
session, a country or a fingerprint. The request's IP and user agent are read,
hashed and dropped inside `src/lib/analytics/handler.ts`; they are never bound
into a statement. Referrer and target URLs are reduced to hostnames before
storage, because query strings are where tokens and addresses leak.

## Dedupe

The `UNIQUE (profile_id, kind, day, visitor_hash, target_host)` constraint is
the dedupe, and the writer uses `ON CONFLICT DO NOTHING`. One visitor on one
day therefore counts once per event kind (and once per clicked host), no matter
how many reloads, tabs or replayed beacons there are. Two beacons racing still
commit exactly one row.

## Why a beacon, not a write in the SSR path

`src/lib/analytics/beacon.ts` sends the events from the browser. A server-side
counter was the alternative, and it gets three things wrong:

1. **The edge can skip the Worker.** Sheets are served with
   `s-maxage=60, stale-while-revalidate=600`, so a cached request never runs
   the Worker. A server counter undercounts exactly the busiest profiles.
2. **The 304 path has no body.** `/[handle].astro` returns a body-less 304
   when `rev` has not moved. Counting there counts revalidations as views;
   not counting there loses them. The beacon only exists on a rendered page,
   so the ETag behaviour is untouched.
3. **Clicks leave the server.** An outbound click never reaches Giftro, so the
   client has to be involved for half the feature anyway.

The tradeoff accepted: without JS (or with an ad blocker) there is no event,
and a beacon can be spoofed. The per-visitor daily dedupe bounds the damage --
one caller can add at most one row per day per handle -- and bots are filtered
by user agent before anything is parsed or written. The alternative, batching
events in KV and flushing later, buys a lower write rate at the cost of
eventual consistency and a second store to reason about; at this scale the
single indexed insert is the simpler correct thing.

`Do Not Track` is honoured by the beacon: an explicit opt-out wins over a
metric.

## The secret

`ANALYTICS_SALT` keys the hash. It is a secret, so it is set with
`wrangler secret put ANALYTICS_SALT`, not in `wrangler.jsonc`. When unset, the
handler falls back to `SESSION_SECRET` with domain separation; with neither,
production records nothing rather than hashing with a guessable constant.
Rotating the salt resets dedupe history (old rows are not comparable to new
ones) but never exposes anything: the rows were opaque hashes already.

## Who can read it

`GET /api/profile/:handle/analytics`, and only for the wallet that owns the
profile (`owner_id`). An unauthenticated request is a 401, another wallet is a
403, and an ownerless profile is a 403 too -- a read never claims a profile the
way a write does. The response is `Cache-Control: private, no-store` and
contains aggregates only, never a `visitor_hash`. The editor's ANALYTICS tab is
the only UI, and it sits behind the same ownership gate as the rest of the
editor.
