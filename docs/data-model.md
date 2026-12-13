# Data model

The whole persistent schema lives in `migrations/`, applied in filename order
against Cloudflare D1 (SQLite). There is no ORM: `src/lib/db/*` writes the SQL
and maps rows to records, and the JSON columns are opaque strings there.

This worktree contains migrations **0001–0010**. A later migration (`0011`) may
exist on another branch; it is not documented here. Wrangler tracks applied
migrations in its own `d1_migrations` table, which is tooling state, not part of
the application schema.

## Migrations at a glance

| #    | File                              | What it does                                                                                            |
| ---- | --------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 0001 | `0001_init.sql`                   | Creates `profile` and `quest`, plus `quest_by_profile`.                                                 |
| 0002 | `0002_drop_live_quest_status.sql` | Rebuilds `quest` to drop the `LIVE` status (SQLite cannot alter a CHECK); `LIVE` rows become `SHIPPED`. |
| 0003 | `0003_org_request.sql`            | Creates `org_request` and `org_request_by_status`.                                                      |
| 0004 | `0004_wallet_ownership.sql`       | Adds `profile_by_owner` (partial) and `org_request.owner_id`.                                           |
| 0005 | `0005_profile_search.sql`         | Creates the `profile_fts` external-content FTS5 table and its three sync triggers.                      |
| 0006 | `0006_mint.sql`                   | Adds the five mint columns to `profile` and the unique partial `profile_by_mint_asset`.                 |
| 0007 | `0007_profile_admin_index.sql`    | Adds `profile_by_created_at`.                                                                           |
| 0008 | `0008_blog_post.sql`              | Creates `blog_post` and seeds four slugs.                                                               |
| 0009 | `0009_account_email.sql`          | Creates `account_email`.                                                                                |
| 0010 | `0010_profile_analytics.sql`      | Creates `profile_analytics` and `profile_analytics_by_profile`.                                         |

## Relationships

```
profile ──1:N──> quest                 (ON DELETE CASCADE)
        ──1:N──> profile_analytics     (ON DELETE CASCADE)
        ──1:0..1─> account_email       (ON DELETE CASCADE)
        <──0..1── org_request.profile_id (ON DELETE SET NULL)

profile <──external content── profile_fts   (by rowid, kept by triggers)

blog_post   (independent: keyed by the build-time content slug)
```

`profile.owner_id` and `org_request.owner_id` hold Solana wallet addresses and
are deliberately **not** foreign keys: a wallet is not a row in any table this
database owns.

## Tables

### `profile`

One row per sheet, `USER` and `ORG` together, sharing one handle namespace.

| Column              | Type    | Constraints / default        | Notes                                                               |
| ------------------- | ------- | ---------------------------- | ------------------------------------------------------------------- |
| `id`                | TEXT    | PRIMARY KEY                  | UUID, chosen by the application.                                    |
| `handle`            | TEXT    | NOT NULL, UNIQUE             | Already normalised by the app. SQLite compares it case-sensitively. |
| `kind`              | TEXT    | NOT NULL, CHECK `USER`/`ORG` | Fixed at creation.                                                  |
| `display_name`      | TEXT    | NOT NULL                     |                                                                     |
| `title`             | TEXT    |                              | Short label, e.g. `BUILDER`.                                        |
| `bio`               | TEXT    |                              |                                                                     |
| `seed`              | INTEGER |                              | Deterministic avatar seed.                                          |
| `joined_on`         | TEXT    | NOT NULL                     | Calendar date `YYYY-MM-DD`.                                         |
| `comms`             | TEXT    | NOT NULL DEFAULT `'[]'`      | JSON array of `Comm`. Display-only.                                 |
| `banner_config`     | TEXT    |                              | Opaque `AnimationConfig` JSON.                                      |
| `banner_url`        | TEXT    |                              | R2 media URL, when a banner has been uploaded.                      |
| `og_url`            | TEXT    |                              | R2 media URL, when a share card has been uploaded.                  |
| `owner_id`          | TEXT    |                              | Owning wallet; `NULL` until claimed. No FK.                         |
| `rev`               | INTEGER | NOT NULL DEFAULT 1           | Bumped on every write that changes what renders.                    |
| `created_at`        | TEXT    | NOT NULL                     | ISO 8601 timestamp.                                                 |
| `updated_at`        | TEXT    | NOT NULL                     | ISO 8601 timestamp.                                                 |
| `mint_asset`        | TEXT    |                              | Core asset address; `NULL` means unminted. Added by 0006.           |
| `mint_signature`    | TEXT    |                              | The transaction that created it.                                    |
| `minted_at`         | TEXT    |                              |                                                                     |
| `donation_lamports` | INTEGER |                              | What actually moved; `0` is a valid free mint.                      |
| `donation_cents`    | INTEGER |                              | What the donor was quoted, in cents.                                |

Indexes:

| Name                    | Definition                                         | Why                                                                                                           |
| ----------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| (implicit)              | UNIQUE on `handle`                                 | The handle is the URL.                                                                                        |
| `profile_by_owner`      | `(owner_id) WHERE owner_id IS NOT NULL`            | The sign-in lookup "does this wallet own a profile". Partial because most rows are ownerless. **Not unique.** |
| `profile_by_mint_asset` | UNIQUE `(mint_asset) WHERE mint_asset IS NOT NULL` | One asset per profile and one profile per asset; also the race guard for concurrent mint confirmations.       |
| `profile_by_created_at` | `(created_at)`                                     | The admin grid's sort and the stats chart's grouping.                                                         |

Invariants the code relies on:

- **One handle namespace.** A `USER` and an `ORG` cannot both be `niraj`.
- **The database does not police handles.** Format, reserved words and
  normalisation are `src/lib/validation/handle.ts`; SQLite enforces only
  uniqueness, and case-sensitively.
- **One profile per wallet is application-level only.** `POST /api/profile`
  checks `findProfileByOwnerId` and answers `409 ALREADY_HAS_PROFILE`, but
  `profile_by_owner` is a plain partial index. Two concurrent creates from one
  wallet are not prevented by the schema (roadmap X-035 tracks proving this).
- **Ownerless profiles are claimed lazily.** The first authenticated write runs
  `UPDATE profile SET owner_id = ? WHERE id = ? AND owner_id IS NULL RETURNING *`;
  at most one caller matches, so exactly one wallet wins. Reads never claim.
- **`rev` is the cache key.** Every write that changes what the sheet renders
  bumps it: a non-empty profile PATCH, every quest insert/update/delete, a
  recorded mint, and the org-approval rename. An empty PATCH deliberately does
  not bump.
- **Mint columns are written together.** `mint_asset` is the discriminator for
  "minted"; `toProfileMint` tolerates `NULL` in the others for rows predating
  0006 and for mints reconciled from the chain (where the donation was never
  learned).
- `comms` and `banner_config` are opaque JSON: written whole by
  `src/lib/db/profile.ts`, never filtered on in SQL.

### `quest`

Self-posted work, owned by a profile.

| Column       | Type    | Constraints / default                                |
| ------------ | ------- | ---------------------------------------------------- |
| `id`         | TEXT    | PRIMARY KEY                                          |
| `profile_id` | TEXT    | NOT NULL, REFERENCES `profile(id)` ON DELETE CASCADE |
| `type`       | TEXT    | NOT NULL, CHECK `PROJECT`/`CONTENT`                  |
| `status`     | TEXT    | NOT NULL, CHECK `SHIPPED`/`IN_PROGRESS`              |
| `title`      | TEXT    | NOT NULL                                             |
| `blurb`      | TEXT    |                                                      |
| `stack`      | TEXT    | NOT NULL DEFAULT `'[]'` (JSON string array)          |
| `link`       | TEXT    | Stored as typed; renderers must add a scheme.        |
| `dated_on`   | TEXT    | Calendar date or NULL.                               |
| `pinned`     | INTEGER | NOT NULL DEFAULT 0, CHECK 0/1                        |
| `sort`       | INTEGER | NOT NULL DEFAULT 0                                   |
| `created_at` | TEXT    | NOT NULL                                             |
| `updated_at` | TEXT    | NOT NULL                                             |

Index: `quest_by_profile (profile_id, pinned DESC, sort)`.

Invariants:

- The FK cascade means an existing quest guarantees its profile exists; the
  ownership check in `src/lib/api/quest.ts` relies on that.
- Writes go through `db.batch()` with a profile `rev` bump, so a quest and the
  sheet's cache key can never disagree. Deletes bump _before_ deleting because
  afterwards the owning profile can no longer be found through the quest.
- `stack` is JSON written by `src/lib/db/quest.ts`; a malformed value degrades
  to `[]` on read rather than throwing.
- The `link` column is not a URL column: `src/lib/validation/quest.ts` rejects
  whitespace and non-`http(s)` schemes, and `questHref` adds `https://` when
  rendering.

### `org_request`

An organisation's application for a handle, and the admin's decision.

| Column          | Type | Constraints / default                                             | Notes                                                                       |
| --------------- | ---- | ----------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `id`            | TEXT | PRIMARY KEY                                                       |                                                                             |
| `handle`        | TEXT | NOT NULL                                                          | **Not unique, not a FK.** A taken handle is a reviewable request.           |
| `contact`       | TEXT | NOT NULL                                                          | Free text (email, Telegram, X).                                             |
| `note`          | TEXT |                                                                   | The requester's case.                                                       |
| `payload`       | TEXT | NOT NULL                                                          | The whole `ProfileCreate` JSON; replayed on approval.                       |
| `status`        | TEXT | NOT NULL DEFAULT `PENDING`, CHECK `PENDING`/`APPROVED`/`REJECTED` |                                                                             |
| `decided_at`    | TEXT |                                                                   | Set with the decision.                                                      |
| `decision_note` | TEXT |                                                                   |                                                                             |
| `profile_id`    | TEXT | REFERENCES `profile(id)` ON DELETE SET NULL                       | The profile approval created.                                               |
| `created_at`    | TEXT | NOT NULL                                                          |                                                                             |
| `updated_at`    | TEXT | NOT NULL                                                          |                                                                             |
| `owner_id`      | TEXT |                                                                   | Added by 0004: the filing wallet, which becomes the new org's owner. No FK. |

Index: `org_request_by_status (status, created_at)`.

Invariants:

- `payload` is opaque here: only `src/lib/validation/orgRequest.ts` writes or
  reads its shape.
- Decisions are conditional writes (`WHERE id = ? AND status = 'PENDING'`), so a
  second decision changes no rows and is answered `409 ALREADY_DECIDED`.
- Approval creates the profile, sets `profile_id` and flips the status in one
  `batch()`. If the handle is claimed it fails unless `releaseTo` names where
  the incumbent goes; the incumbent is **renamed**, never deleted, and its
  `rev` bumps because its URL moved.
- A deleted profile leaves the decided request behind with `profile_id = NULL`.

### `profile_fts` (virtual)

FTS5 external-content table over `profile`, columns `handle`, `display_name`,
`title`, `bio`, with `content = 'profile'`. It stores only the inverted index,
not a second copy of the text. The three triggers created in 0005 are the only
sync:

- `profile_fts_insert` after INSERT,
- `profile_fts_update` after UPDATE (issue FTS5's `'delete'` command with the old
  values, then insert the new ones),
- `profile_fts_delete` after DELETE.

Invariants: never write to `profile_fts` directly; rows are addressed by
`profile.rowid`, which is what `src/lib/db/search.ts` joins on. It can never
hold text the `profile` row does not.

### `blog_post`

Publish state for posts whose content lives in `blogs/*.md` and is baked in at
build time.

| Column       | Type    | Constraints / default                         |
| ------------ | ------- | --------------------------------------------- |
| `slug`       | TEXT    | PRIMARY KEY — the content-collection entry id |
| `published`  | INTEGER | NOT NULL DEFAULT 0                            |
| `updated_at` | TEXT    | NOT NULL                                      |

0008 seeds four rows:
`1-gif-intro-generator-architecture` (published),
`2-astro-cloudflare-seo-performance`, `3-astro-performance-wallet-provider-incident`
and `4-web3-minting-soulbound-tokens` (drafts).

Invariants:

- **Absence of a row means draft.** The public blog 404s unless this table says
  the slug is published, so a new markdown file is safe until toggled.
- The admin toggle is an `INSERT … ON CONFLICT(slug) DO UPDATE`, so it works for
  seeded and unseeded slugs alike.
- `slug` must match the content collection id; nothing in SQL enforces that,
  because the collection is build-time files, not a table.

### `account_email`

The optional contact email, kept apart from `profile` on purpose.

| Column       | Type | Constraints / default                                   |
| ------------ | ---- | ------------------------------------------------------- |
| `profile_id` | TEXT | PRIMARY KEY, REFERENCES `profile(id)` ON DELETE CASCADE |
| `email`      | TEXT | NOT NULL                                                |
| `created_at` | TEXT | NOT NULL                                                |
| `updated_at` | TEXT | NOT NULL                                                |

Invariants: at most one address per profile; the only lookup is by primary key;
the write is an upsert and the clear is a delete. It is deliberately absent
from the public `Profile` type and every public query, because `profile` is read
publicly with `SELECT *` and a careless spread would publish the address. Email
is lower-cased and validated before it reaches this table.

### `profile_analytics`

Privacy-preserving aggregate events.

| Column          | Type    | Constraints / default                                               | Notes                                            |
| --------------- | ------- | ------------------------------------------------------------------- | ------------------------------------------------ |
| `id`            | INTEGER | PRIMARY KEY                                                         |                                                  |
| `profile_id`    | TEXT    | NOT NULL, REFERENCES `profile(id)` ON DELETE CASCADE                |                                                  |
| `kind`          | TEXT    | NOT NULL, CHECK `VIEW`/`LINK_CLICK`                                 |                                                  |
| `day`           | TEXT    | NOT NULL                                                            | UTC `YYYY-MM-DD` bucket.                         |
| `visitor_hash`  | TEXT    | NOT NULL                                                            | HMAC hex of IP + UA + day; not reversible.       |
| `referrer_host` | TEXT    |                                                                     | Hostname only; NULL for direct views and clicks. |
| `target_host`   | TEXT    | NOT NULL DEFAULT `''`                                               | Clicked host; `''` for views.                    |
| `created_at`    | TEXT    | NOT NULL                                                            |                                                  |
|                 |         | UNIQUE (`profile_id`, `kind`, `day`, `visitor_hash`, `target_host`) | The dedupe.                                      |

Index: `profile_analytics_by_profile (profile_id, kind, day)`.

Invariants:

- There is deliberately **no column** for IP, user agent, path, session,
  country or fingerprint; the writer hashes and drops them before binding.
- The UNIQUE key is the dedupe: the writer uses `ON CONFLICT DO NOTHING`, so a
  reload, second tab or replayed beacon adds nothing, and two racing beacons
  still commit one row.
- Aggregates are `GROUP BY` over these rows (no rollup table), so they cannot
  drift from the events.
- Rows cascade with the profile.

## Cross-cutting invariants

- **IDs.** `profile.id`, `quest.id` and `org_request.id` are UUIDs generated by
  the application (`crypto.randomUUID()`); `profile_analytics.id` is SQLite's
  integer; `blog_post.slug` is a natural key shared with the content
  collection. Paths that accept an id treat it as opaque.
- **Timestamps vs dates.** `created_at`/`updated_at`/`minted_at` are ISO 8601
  instants. `joined_on`, `dated_on` and analytics `day` are calendar buckets,
  stored and compared as strings, never parsed into a local `Date`.
- **JSON columns are opaque.** `profile.comms`, `profile.banner_config`,
  `quest.stack` and `org_request.payload` are written whole by their owning
  module. Readers must not assume a shape; `banner.ts` merges every field over
  a default precisely because a malformed value must not throw a render.
- **Concurrency guards are conditional writes or unique indexes:** owner claim
  (`WHERE owner_id IS NULL`), mint record (`WHERE mint_asset IS NULL` plus the
  unique partial index), org decisions (`WHERE status = 'PENDING'`), analytics
  dedupe (UNIQUE + `ON CONFLICT DO NOTHING`), and handle uniqueness.
- **What the schema does not enforce:** handle format or normalisation, one
  profile per wallet, wallet-address validity, `blog_post.slug` matching a
  content entry, or JSON column shape. Each is enforced (or not) in the layer
  named above.
