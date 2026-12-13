# HTTP API reference

Every route the Worker serves under `/api`, plus the one public media route
outside it. This documents the code as it stands: the route files under
`src/pages/api/` are the index, and each one wires a handler from
`src/lib/api/` (or a neighbouring module) into `env.DB`.

The API is **unversioned** and same-origin. There is no `/v1` prefix, no API
key, and no CORS except on oEmbed. The browser client in `src/lib/api/client.ts`
is the reference consumer.

Base URL: `https://giftro.fun` in production, `http://localhost:4321` in local
development.

## Conventions

- Responses are JSON (`content-type: application/json; charset=utf-8`) unless a
  route says otherwise.
- IDs are opaque server-generated strings: UUIDs for profiles, quests and org
  requests; an integer for analytics rows; a content-collection slug for blog
  posts. Never parse one.
- **Handles in a path are normalised (NFKC, trimmed, lowercased) but not
  validated.** An unclaimable handle is a `404`, exactly like a handle nobody
  has claimed.
- Request bodies are capped at **64 KiB** of JSON. A larger body is a
  `413 PAYLOAD_TOO_LARGE` before any field validation runs.
- Only the methods listed here are implemented. Anything else on the same path
  is not part of the contract.
- Non-GET requests from scripts may need an `Origin` header: Astro's CSRF check
  rejects origin-less form submissions, and the admin gate independently
  requires `Origin` to match the request's own origin on every state-changing
  admin request. Browsers send it automatically.

## Authentication

There are three levels.

| Level                 | How it is proved                                                                       | Applies to                                                                                                               |
| --------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **Public**            | Nothing.                                                                               | Profile/sheet reads, quest reads, search, handle check, mint quote, oEmbed, metadata, OG image, media, analytics beacon. |
| **Wallet session**    | The `giftro-session` cookie, an HMAC-SHA256 token `address.exp.mac`.                   | Profile create, quest writes, mint record, uploads, org requests, GitHub import, email settings, analytics summary.      |
| **Profile owner**     | A wallet session whose address equals `profile.owner_id`.                              | Profile PATCH/DELETE, quest writes, mint record, uploads.                                                                |
| **Cloudflare Access** | A verified Access JWT (`Cf-Access-Jwt-Assertion` header or `CF_Authorization` cookie). | Everything under `/api/admin/*` (and `/admin`), enforced in `src/middleware.ts`.                                         |

Sign-in is SIWS: `POST /api/auth/nonce` → sign the message with the wallet →
`POST /api/auth/verify` sets the session cookie. The cookies are described in
[`cookies.md`](./cookies.md).

An **ownerless** profile (`owner_id IS NULL`) is claimed by the first
authenticated wallet that successfully writes to it (PATCH, quest write, mint,
upload). A read never claims one. Two wallets racing to claim: exactly one wins,
the other gets `403`.

The admin gate is configured by `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`; it
**fails closed** when either is unset. `import.meta.env.DEV` bypasses it, so
local dev needs no Cloudflare account. A refusal is `403` with the JSON error
envelope for `/api/*` (plain text for the admin page).

## Errors

One envelope for the whole API:

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "One or more fields were rejected.",
    "fields": [{ "field": "handle", "reason": "TOO_SHORT" }]
  }
}
```

`code` is what clients branch on, `message` is for humans, and `fields` appears
only on validation failures. `reason` is a machine constant (`REQUIRED`,
`TOO_LONG`, `CHARSET`, `NOT_ALLOWED`, …); `src/lib/api/client.ts` maps the common
ones to display text.

| Code                  | Usual status    | Meaning                                                                                                       |
| --------------------- | --------------- | ------------------------------------------------------------------------------------------------------------- |
| `INVALID_JSON`        | 400             | Body was not valid JSON, or a required JSON field was missing/too long.                                       |
| `INVALID_BODY`        | 400             | Body was not the shape the endpoint reads at all (e.g. not multipart).                                        |
| `VALIDATION_FAILED`   | 422             | Body parsed but one or more fields were rejected; `fields` explains which.                                    |
| `INVALID_HANDLE`      | —               | Declared in the error union, not emitted by any route today.                                                  |
| `NOT_FOUND`           | 404             | No such profile, quest, org request, blog post or media.                                                      |
| `HANDLE_TAKEN`        | 409             | A profile already holds that handle.                                                                          |
| `RELEASE_TAKEN`       | 409             | The handle an incumbent was to be renamed to is itself taken.                                                 |
| `ALREADY_DECIDED`     | 409             | The org request was already approved or rejected.                                                             |
| `FORBIDDEN`           | 403             | Authenticated, but not allowed (wrong wallet, no admin Access, cross-origin admin request).                   |
| `UNAUTHORIZED`        | 401             | No valid wallet identity on the request.                                                                      |
| `ALREADY_HAS_PROFILE` | 409             | That wallet already owns a profile — one per wallet.                                                          |
| `MINT_UNAVAILABLE`    | 503             | Minting is not configured, the price feed is down, or Solana could not be reached.                            |
| `MINT_UNVERIFIED`     | 403/409/422/502 | The chain did not confirm the asset is a soulbound Giftro owned by this wallet. Status depends on the reason. |
| `ASSET_TAKEN`         | 409             | That asset is already recorded against another profile.                                                       |
| `RATE_LIMITED`        | 429             | Too many requests from this client in the current window.                                                     |
| `PAYLOAD_TOO_LARGE`   | 413             | The body (or uploaded file) is over the endpoint's limit.                                                     |
| `INTERNAL`            | 500             | Unexpected server failure. The detail stays in the Worker log.                                                |

Any uncaught failure in an `/api` route becomes the `INTERNAL` envelope via the
middleware; a page keeps Astro's own error page. The response never carries SQL,
a stack trace or a binding value.

## Rate limiting

A fixed-window counter per client IP and bucket, kept in the `SESSION` KV
namespace and enforced in `src/middleware.ts` **before** auth or the admin
gate. A rate-limited request therefore gets `429` even if it would also have
been `401`.

| Bucket           | Route                   | Limit / window |
| ---------------- | ----------------------- | -------------- |
| `auth:nonce`     | `POST /api/auth/nonce`  | 20 / min       |
| `auth:verify`    | `POST /api/auth/verify` | 10 / min       |
| `profile:create` | `POST /api/profile`     | 5 / min        |
| `upload`         | `POST /api/upload`      | 20 / min       |
| `search`         | `GET /api/search`       | 60 / min       |
| `mint:quote`     | `GET /api/mint/quote`   | 30 / min       |
| `og`             | `GET /api/og/*`         | 120 / min      |

A `429` carries `retry-after`, `x-ratelimit-limit` and `x-ratelimit-remaining: 0`
alongside the standard envelope. The client key is `CF-Connecting-IP`, with
`x-real-ip` / `x-forwarded-for` / `local` as fallbacks for local dev.

Two honest caveats, both from KV being eventually consistent: a concurrent
burst can undercount, and requests spread across Cloudflare locations can each
get a full window. It is abuse protection, not an exact quota. A KV outage
**fails open** rather than locking everyone out. Every other route has no
limiter.

---

## Auth

### `POST /api/auth/nonce`

Public · rate limit `auth:nonce` (20/min).

No request body.

`200`

```json
{ "nonce": "6f0c…", "issuedAt": "2026-12-13T19:00:00.000Z" }
```

Also sets `giftro-nonce` (`HttpOnly`, `SameSite=Lax`, `Path=/`, 5-minute
`Max-Age`, `Secure` on HTTPS). The nonce is what `/verify` checks the signed
message against; it is also marked spent in KV when `SESSION` is bound.

Errors: `429 RATE_LIMITED`.

### `POST /api/auth/verify`

Public (needs the `giftro-nonce` cookie) · rate limit `auth:verify` (10/min).

Request body:

```json
{ "message": "<the SIWS text>", "signature": "<base64 Ed25519 signature>" }
```

`200`

```json
{ "address": "<wallet>", "profile": { … } | null }
```

Sets the `giftro-session` cookie (30 days, `HttpOnly`, `SameSite=Lax`,
host-only) and clears `giftro-nonce`. `profile` is `null` when the wallet has no
profile yet — that is the sign-up-vs-sign-in fork.

Errors:

- `400 INVALID_JSON` — malformed JSON, or `message`/`signature` missing,
  not strings, or longer than their DoS bounds (1024 / 256 chars).
- `401 UNAUTHORIZED` — sign-in not configured (no `SESSION_SECRET` in
  production); malformed SIWS message; missing or expired nonce cookie; nonce
  already used; stale `issuedAt` or a `domain` that is not this host; invalid
  signature.
- `413 PAYLOAD_TOO_LARGE`, `429 RATE_LIMITED`.

### `GET /api/auth/session`

Wallet session.

`200`

```json
{ "profile": { … } | null, "address": "<wallet>" }
```

Errors: `401 UNAUTHORIZED` when the cookie is absent, expired, tampered with or
revoked.

### `POST /api/auth/logout`

Public.

No request body. `200 { "ok": true }`, clearing the session cookie. No server
state to clean up: revocation is by expiry.

---

## Profiles

### `POST /api/profile`

Wallet session · rate limit `profile:create` (5/min).

Request body (`ProfileCreate`):

| Field          | Required | Type            | Notes                                                                                                   |
| -------------- | -------- | --------------- | ------------------------------------------------------------------------------------------------------- |
| `handle`       | yes      | string          | Normalised and validated: 4–32 chars, `a-z0-9-`, no edge hyphen, not reserved.                          |
| `kind`         | yes      | `USER` \| `ORG` | Fixed for the profile's life.                                                                           |
| `displayName`  | yes      | string          | ≤ 80 chars.                                                                                             |
| `joinedOn`     | yes      | string          | Calendar date, `YYYY-MM-DD`.                                                                            |
| `title`        | no       | string \| null  | ≤ 48.                                                                                                   |
| `bio`          | no       | string \| null  | ≤ 280.                                                                                                  |
| `seed`         | no       | integer \| null | 0 … 2 147 483 647; avatar seed.                                                                         |
| `comms`        | no       | `Comm[]`        | ≤ 12 items; each `{ label (≤24), handle (≤120), icon? (≤32), tone? (≤24), pinned? }`; at most 6 pinned. |
| `bannerConfig` | no       | object \| null  | Opaque `AnimationConfig`, serialised size ≤ 8 KiB.                                                      |
| `bannerUrl`    | no       | string \| null  | ≤ 512.                                                                                                  |
| `ogUrl`        | no       | string \| null  | ≤ 512.                                                                                                  |

`201` with the created `Profile` and `Location: /api/profile/<handle>`.

Errors:

- `401 UNAUTHORIZED` — no session.
- `409 ALREADY_HAS_PROFILE` — this wallet already owns a profile. Checked
  before the body is read, so it wins over a malformed body.
- `400 INVALID_JSON`, `413 PAYLOAD_TOO_LARGE`, `422 VALIDATION_FAILED`.
- `409 HANDLE_TAKEN` — the handle is already claimed.
- `429 RATE_LIMITED`.

### `GET /api/profile/:handle`

Public.

`200` with the full `Profile`:

```json
{
  "id": "…",
  "handle": "niraj",
  "kind": "USER",
  "displayName": "Niraj",
  "title": null,
  "bio": null,
  "seed": 1234,
  "joinedOn": "2026-01-01",
  "comms": [],
  "bannerConfig": null,
  "bannerUrl": null,
  "ogUrl": null,
  "ownerId": "<wallet> | null",
  "mint": null,
  "rev": 3,
  "createdAt": "…",
  "updatedAt": "…"
}
```

`mint` is `null` or
`{ asset, signature, mintedAt, donationLamports, donationCents }`.
`ownerId` is the owning wallet and is public in this response.

Errors: `404 NOT_FOUND`.

### `PATCH /api/profile/:handle`

Profile owner (an ownerless profile is claimed here).

Request body: any subset of the writable fields above except `handle` and
`kind` (both are ignored if sent). An empty patch is a no-op and deliberately
does **not** bump `rev`.

`200` with the updated `Profile`. A non-empty patch bumps `rev` and
`updatedAt`.

Errors: `404 NOT_FOUND` (looked up before auth), `401 UNAUTHORIZED`,
`403 FORBIDDEN`, `400 INVALID_JSON`, `413 PAYLOAD_TOO_LARGE`,
`422 VALIDATION_FAILED`, `500 INTERNAL`.

### `DELETE /api/profile/:handle`

Profile owner.

`204` no content. Cascades: quests, analytics rows and the account email are
deleted; a decided org request that pointed at the profile gets
`profile_id = NULL`. Every session for the wallet is revoked (best effort).

Errors: `404 NOT_FOUND`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `500 INTERNAL`.

---

## Quests

### `GET /api/profile/:handle/quests`

Public.

`200` with a `Quest[]`, ordered `pinned DESC, sort, created_at`:

```json
[
  {
    "id": "…",
    "profileId": "…",
    "type": "PROJECT",
    "status": "SHIPPED",
    "title": "Giftro",
    "blurb": null,
    "stack": ["astro", "cloudflare"],
    "link": "github.com/x",
    "datedOn": "2026-01-01",
    "pinned": true,
    "sort": 0,
    "createdAt": "…",
    "updatedAt": "…"
  }
]
```

Errors: `404 NOT_FOUND` (unknown profile).

### `POST /api/profile/:handle/quests`

Profile owner.

Request body (`QuestCreate`):

| Field     | Required | Type                       | Notes                                                         |
| --------- | -------- | -------------------------- | ------------------------------------------------------------- |
| `type`    | yes      | `PROJECT` \| `CONTENT`     |                                                               |
| `status`  | yes      | `IN_PROGRESS` \| `SHIPPED` |                                                               |
| `title`   | yes      | string                     | ≤ 80.                                                         |
| `blurb`   | no       | string \| null             | ≤ 200.                                                        |
| `stack`   | no       | string[]                   | ≤ 8 items, each ≤ 24.                                         |
| `link`    | no       | string \| null             | ≤ 512, no whitespace, only `http(s):` if a scheme is present. |
| `datedOn` | no       | string \| null             | `YYYY-MM-DD`.                                                 |
| `pinned`  | no       | boolean                    |                                                               |
| `sort`    | no       | integer                    | 0 … 2 147 483 647; defaults to the end of the list.           |

`201` with the created `Quest` and `Location: /api/quest/<id>`. In the same
`batch()` the owning profile's `rev` is bumped.

Errors: `404 NOT_FOUND`, `401 UNAUTHORIZED`, `403 FORBIDDEN`,
`400 INVALID_JSON`, `413 PAYLOAD_TOO_LARGE`, `422 VALIDATION_FAILED`,
`500 INTERNAL`.

### `GET /api/quest/:id`

Public. `200` with the `Quest` or `404 NOT_FOUND`.

### `PATCH /api/quest/:id`

Owner of the quest's profile.

Request body: any subset of the quest fields. An empty patch is a no-op and
does not bump `rev`; a non-empty one bumps the owning profile's `rev` in the
same batch.

`200` with the updated `Quest`.

Errors: `404 NOT_FOUND`, `401 UNAUTHORIZED`, `403 FORBIDDEN`,
`400 INVALID_JSON`, `413 PAYLOAD_TOO_LARGE`, `422 VALIDATION_FAILED`,
`500 INTERNAL`.

### `DELETE /api/quest/:id`

Owner of the quest's profile.

`204` no content. The profile's `rev` is bumped before the row is deleted (the
bump needs the quest row to find its profile).

Errors: `404 NOT_FOUND`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `500 INTERNAL`.

---

## Discovery

### `GET /api/search`

Public · rate limit `search` (60/min).

Query parameters:

| Param      | Default     | Notes                                                   |
| ---------- | ----------- | ------------------------------------------------------- |
| `q`        | `''`        | Truncated to 100 chars. Empty means no results.         |
| `kind`     | `ALL`       | `ALL` \| `USER` \| `ORG` (case-insensitive).            |
| `sort`     | `relevance` | `relevance` \| `newest` \| `handle` (case-insensitive). |
| `page`     | `1`         | 1-based, capped at 1000.                                |
| `pageSize` | `8`         | 1–50.                                                   |

`200`

```json
{
  "results": [
    { "handle": "niraj", "displayName": "Niraj", "title": null, "kind": "USER", "seed": 1234 }
  ],
  "total": 1,
  "page": 1,
  "pageSize": 8,
  "pageCount": 1
}
```

`total` is the match count for the query and filter, independent of the page.
Search unions an FTS5 match over handle/display name/title/bio with a
handle-prefix scan, then dedupes.

Errors: `422 VALIDATION_FAILED` for an unknown `kind` or `sort` (field
`NOT_ALLOWED`), `429 RATE_LIMITED`.

### `GET /api/handle/:handle`

Public, no rate limit.

Always `200` — an unusable handle is a fact, not an error:

```json
{ "handle": "niraj", "valid": true, "available": false }
{ "handle": "new", "valid": false, "reason": "RESERVED", "available": false }
```

`reason` is one of `TOO_SHORT`, `TOO_LONG`, `CHARSET`, `EDGE_HYPHEN`,
`RESERVED`.

---

## Org requests

### `POST /api/org-request`

Wallet session (the filer becomes the org's owner if approved).

Request body: exactly a `POST /api/profile` body (with `kind` forced to
`ORG`) plus:

| Field     | Required | Type           | Notes                                       |
| --------- | -------- | -------------- | ------------------------------------------- |
| `contact` | yes      | string         | ≤ 160; how the admin reaches the requester. |
| `note`    | no       | string \| null | ≤ 500; the case for the org.                |

A handle already claimed by someone else is accepted on purpose: that is how an
impersonator gets reported.

`201` with the stored `OrgRequest` (its `profile` is the draft, `claimedBy` the
current holder if any) and `Location: /api/admin/org-request/<id>`.

Errors: `401 UNAUTHORIZED`, `400 INVALID_JSON`, `413 PAYLOAD_TOO_LARGE`,
`422 VALIDATION_FAILED` (including `kind` not `ORG`).

No rate limiter is attached to this route.

---

## Minting

### `GET /api/mint/quote`

Public · rate limit `mint:quote` (30/min).

`200`

```json
{
  "config": {
    "cluster": "devnet",
    "rpcUrl": "https://…",
    "treasury": "<base58>",
    "collection": null
  },
  "solUsd": 142.6,
  "expiresAt": 1765650000,
  "tiers": [{ "cents": 100, "label": "$1", "blurb": "…", "lamports": 70000000 }],
  "lamportsPerCent": 700000,
  "maxCents": 1000000
}
```

`expiresAt` is Unix seconds (30-second TTL). `config.rpcUrl` is the _public_
RPC; the server's own DAS endpoint is never exposed.

Errors: `503 MINT_UNAVAILABLE` when minting is unconfigured or both price
sources fail, `429 RATE_LIMITED`.

### `POST /api/mint/:handle`

Profile owner.

Request body is either `{}` or a claim:

```json
{
  "asset": "<base58 asset id>",
  "signature": "<transaction signature>",
  "donationCents": 100,
  "donationLamports": 70000000
}
```

`{}` asks the server to look at the chain for an asset owned by this wallet
whose metadata URI matches this profile (`discover`). A claim asks it to check
that one asset (`verify`). Either way the chain decides.

`201` with the profile when the mint was recorded; `200` with the profile when
it was already recorded (a retry or a second tab) or when a concurrent request
won the race. Recording bumps `rev`.

Errors:

- `503 MINT_UNAVAILABLE` — minting unconfigured, or Solana unreachable.
- `404 NOT_FOUND`, `401 UNAUTHORIZED`, `403 FORBIDDEN`.
- `400 INVALID_JSON`, `413 PAYLOAD_TOO_LARGE`.
- `422 VALIDATION_FAILED` — malformed claim fields.
- `409 MINT_UNVERIFIED` — asset not indexed yet (retryable).
- `403 MINT_UNVERIFIED` — asset not owned by the session wallet.
- `422 MINT_UNVERIFIED` — wrong collection, transferable (not soulbound), or
  burned.
- `502 MINT_UNVERIFIED` — any other verification failure.
- `409 ASSET_TAKEN` — the asset is already recorded against another profile.

No rate limiter is attached to this route.

---

## Media and artifacts

### `POST /api/upload`

Wallet session + owner of the profile named in the form · rate limit `upload`
(20/min), R2 binding `MEDIA`.

`multipart/form-data` with:

| Field    | Notes                                       |
| -------- | ------------------------------------------- |
| `handle` | The profile to store under.                 |
| `kind`   | `banner` or `og`.                           |
| `file`   | One image: GIF, PNG, JPEG or WebP, ≤ 2 MiB. |

The bytes decide the type (magic numbers); a declared `File.type` that
disagrees is rejected rather than trusted.

`201`

```json
{
  "url": "https://…/media/profiles/<handle>/banner-<hash>.gif",
  "key": "…",
  "contentType": "image/gif",
  "size": 12345
}
```

Keys are content-addressed, so re-uploading identical bytes is a no-op and a
key's bytes can never change.

Errors: `401 UNAUTHORIZED`; `413 PAYLOAD_TOO_LARGE` (declared body or file too
large); `400 INVALID_BODY` (not multipart); `422 VALIDATION_FAILED` for
`handle: REQUIRED`, `kind: NOT_ALLOWED`, `file: REQUIRED`, `file: EMPTY`,
`file: UNSUPPORTED_TYPE`, `file: TYPE_MISMATCH`; `404 NOT_FOUND`;
`403 FORBIDDEN`; `429 RATE_LIMITED`.

### `GET /media/:key`

Public. Not under `/api`, but it is the read side of the upload above.

`200` with the stored bytes, `content-type` from the upload, `etag: "<key>"`,
`cache-control: public, max-age=31536000, immutable`, `x-content-type-options:
nosniff`. `304` when `If-None-Match` matches the ETag.

Only keys matching `profiles/<handle>/<banner|og>-<hash>.<ext>` are looked up at
all, so this cannot read arbitrary bucket contents.

Errors: `404 NOT_FOUND` (invalid key shape or missing object).

### `GET /api/og/:handle.png`

Public · rate limit `og` (120/min).

`200` with a rendered PNG share card, `ETag: "og-<handle>-<rev>"`, and
`Cache-Control: public, max-age=300, s-maxage=3600, stale-while-revalidate=86400`.
`304` when `If-None-Match` matches.

Errors: `404 NOT_FOUND` (unknown profile), `429 RATE_LIMITED`.

### `GET /api/metadata/:id.json`

Public. `:id` is the **profile id**, not the handle, because a minted asset
stores this URL permanently and org approval can rename a handle.

`200`

```json
{
  "name": "Niraj",
  "symbol": "GIFTRO",
  "description": "A builder on Giftro, at level 2.",
  "external_url": "https://giftro.fun/niraj",
  "attributes": [
    { "trait_type": "Handle", "value": "niraj" },
    { "trait_type": "Kind", "value": "USER" },
    { "trait_type": "Level", "value": 2 },
    { "trait_type": "Aura", "value": 120 },
    { "trait_type": "Quests", "value": 3 },
    { "trait_type": "Joined", "value": "2026-01-01" }
  ],
  "image": "…",
  "properties": { "files": [{ "uri": "…", "type": "image/gif" }], "category": "image" }
}
```

`image`/`properties` are omitted when the profile has no banner or OG URL.
`Cache-Control: public, max-age=300`, `ETag: "giftro-meta-<id>-<rev>"`.

Errors: `404 NOT_FOUND`.

---

## oEmbed

### `GET /api/oembed`

Public, read-only, CORS `*` on success.

Query parameters: `url` (required), `format` (only `json`), `maxwidth`,
`maxheight` (clamped to the default 480×640; they can shrink the widget, never
grow it).

`200`

```json
{
  "version": "1.0",
  "type": "rich",
  "provider_name": "Giftro",
  "provider_url": "https://giftro.fun",
  "title": "Niraj on Giftro",
  "author_name": "Niraj",
  "author_url": "https://giftro.fun/niraj",
  "html": "<iframe src=\"https://giftro.fun/embed/niraj\" …></iframe>",
  "width": 480,
  "height": 640
}
```

`url` must be this origin's sheet (`/<handle>`) or widget (`/embed/<handle>`);
a provider that rendered any URL would be a link-preview service for the whole
internet.

Errors: `400 VALIDATION_FAILED` when `url` is missing; `501` plain text when
`format` is anything but `json`; `404 NOT_FOUND` for a foreign URL, an invalid
handle or an unknown profile.

---

## Account and onboarding

### `PATCH /api/account/email`

Wallet session (must own a profile).

Request body: `{ "email": string | null }`. `null` or `""` clears the address.

`200 { "email": "you@example.com" }` (or `{ "email": null }` after clearing).

Errors: `401 UNAUTHORIZED`, `404 NOT_FOUND` (no profile for this wallet),
`400 INVALID_JSON`, `413 PAYLOAD_TOO_LARGE`, `422 VALIDATION_FAILED`
(`EXPECTED_STRING`, or an email reason: `REQUIRED`, `TOO_LONG`, `INVALID`).

The address lives in its own `account_email` table and is never returned by a
public endpoint.

### `POST /api/import/github`

Wallet session.

Request body: `{ "username": string }`. Accepts a bare login, `@login` or a
GitHub URL.

`200`

```json
{
  "username": "octocat",
  "displayName": "The Octocat",
  "bio": null,
  "comms": [{ "label": "GITHUB", "handle": "octocat", "tone": "lavender" }]
}
```

Nothing from the body becomes data: every returned field came from GitHub.

Errors: `401 UNAUTHORIZED`; `400 INVALID_JSON` / `413`; `422 VALIDATION_FAILED`
(username missing or not a GitHub username); `404 NOT_FOUND`; `429
RATE_LIMITED` (GitHub's limit, with `retry-after`); `502 IMPORT_FAILED` when
GitHub did not answer.

No local rate limiter; the upstream anonymous limit (60/hour per IP) is the
real bound.

---

## Analytics

### `POST /api/analytics/event`

Public write-only beacon.

Request body:

```json
{ "handle": "niraj", "kind": "VIEW", "source": "https://example.com/post" }
```

`kind` is `VIEW` or `LINK_CLICK`; `source` is optional (referrer for a view,
full outbound URL for a click; only its host is kept, truncated at 2048
chars).

`204` no content on success, and also for: a bot or missing user agent, an
unknown handle, or a deployment with no analytics salt. Those are deliberately
indistinguishable, so the endpoint is not a handle-availability oracle.

Errors: `400 INVALID_JSON`, `413 PAYLOAD_TOO_LARGE`, `422 VALIDATION_FAILED`
(bad event shape). No rate limiter is attached.

### `GET /api/profile/:handle/analytics`

Profile owner, by wallet. An ownerless profile is `403` here: a read never
claims it.

`200`

```json
{
  "totals": { "views": 12, "visitors": 9, "clicks": 3 },
  "viewsByDay": [{ "day": "2026-12-13", "views": 4 }],
  "referrers": [{ "host": "x.com", "views": 2 }],
  "links": [{ "host": "github.com", "clicks": 2 }]
}
```

`Cache-Control: private, no-store`. Aggregates only; no `visitor_hash` ever
leaves the server.

Errors: `404 NOT_FOUND`, `401 UNAUTHORIZED`, `403 FORBIDDEN`.

---

## Admin

All of these are under the Cloudflare Access gate in `src/middleware.ts`:
`403 FORBIDDEN` without a valid Access JWT, when the deployment is
unconfigured, or when a state-changing request is cross-origin. In local dev the
gate is bypassed. They have no rate limiter.

### `GET /api/admin/org-requests`

Query: `status` = `PENDING` | `APPROVED` | `REJECTED` (omit for all; pending
first, then oldest first).

`200 { "requests": [ … ] }` where each item is the `OrgRequest` record
(`id`, `handle`, `contact`, `note`, `profile` draft, `ownerId`, `status`,
`decidedAt`, `decisionNote`, `profileId`, `claimedBy`, `createdAt`,
`updatedAt`).

Errors: `422 VALIDATION_FAILED` (unknown status), `403 FORBIDDEN`.

### `POST /api/admin/org-request/:id`

Request body:

```json
{ "decision": "APPROVE" | "REJECT", "note": "…", "releaseTo": "<handle>" }
```

`note` ≤ 500 and `releaseTo` are optional. Approving over a claimed handle
requires `releaseTo`; the incumbent is renamed there (never deleted) in the
same batch that creates the org. `releaseTo` is ignored when nobody holds the
handle.

`200`

```json
{ "ok": true, "request": { … }, "profile": { … } | null }
```

`profile` is the created org on approval, `null` on rejection.

Errors: `400 INVALID_JSON`, `413 PAYLOAD_TOO_LARGE`, `422 VALIDATION_FAILED`;
`404 NOT_FOUND`; `409 ALREADY_DECIDED`; `409 HANDLE_TAKEN` (claimed handle and
no `releaseTo`); `409 RELEASE_TAKEN`; `403 FORBIDDEN`.

### `GET /api/admin/profiles`

Query: `kind` (`USER` | `ORG`), `q` (matches handle, display name or comms
text), `page` (0-based, default 0), `pageSize` (1–100, default 50).

`200 { "profiles": [ … ], "total": 123 }`, newest signups first.

Errors: `422 VALIDATION_FAILED` (unknown kind), `403 FORBIDDEN`.

### `GET /api/admin/stats`

`200`

```json
{
  "total": 42,
  "byKind": { "USER": 40, "ORG": 2 },
  "mintedCount": 5,
  "signupsByDay": [{ "day": "2026-12-13", "count": 3 }],
  "pendingOrgRequests": 1
}
```

`signupsByDay` covers the last 30 days. Errors: `403 FORBIDDEN`.

### `GET /api/admin/blog-posts`

`200`

```json
{
  "posts": [
    {
      "slug": "1-gif-intro-generator-architecture",
      "title": "…",
      "description": "…",
      "published": true,
      "updatedAt": "…"
    }
  ]
}
```

A post with no `blog_post` row is reported as unpublished (draft), matching the
public site's default. Sorted by slug. Errors: `403 FORBIDDEN`.

### `POST /api/admin/blog-post/:slug`

Request body: `{ "published": boolean }`.

`200 { "slug": "…", "published": true, "updatedAt": "…" }` (upserted).

Errors: `400 INVALID_JSON`, `413 PAYLOAD_TOO_LARGE`, `422 VALIDATION_FAILED`
(`published` required / not a boolean), `404 NOT_FOUND` (no content entry with
that slug), `403 FORBIDDEN`.

---

## What is not in `openapi.yaml`

[`openapi.yaml`](./openapi.yaml) is a skeleton for the public JSON surface. It
deliberately omits:

- everything under `/api/admin/*` (Access-gated, not public);
- `POST /api/upload` (multipart, not JSON);
- `GET /api/og/:handle.png` and `GET /media/:key` (binary responses);
- the cookie side effects of the auth routes (documented above, not
  expressible in the spec).
