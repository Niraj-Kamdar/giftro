# HTTP API reference

Every route the Worker serves under `/api`, plus the one public media route
outside it. This documents the code as it stands: the route files under
`src/pages/api/` are the index, and each one wires a handler from
`src/lib/api/` (or a neighbouring module) into `env.DB`.

The API is **unversioned** and same-origin, with one exception: `/api/v1` is
the versioned, key-authenticated public surface (see [Public API v1](#public-api-v1)).
There is no CORS except on oEmbed. The browser client in `src/lib/api/client.ts`
is the reference consumer of the unversioned API.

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

There are four levels.

| Level                 | How it is proved                                                                       | Applies to                                                                                                               |
| --------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **Public**            | Nothing.                                                                               | Profile/sheet reads, quest reads, search, handle check, mint quote, oEmbed, metadata, OG image, media, analytics beacon. |
| **Wallet session**    | The `giftro-session` cookie, an HMAC-SHA256 token `address.exp.mac`.                   | Profile create, quest writes, mint record, uploads, org requests, GitHub import, email settings, analytics summary, API-key and webhook management. |
| **Profile owner**     | A wallet session whose address equals `profile.owner_id`.                              | Profile PATCH/DELETE, quest writes, mint record, uploads.                                                                |
| **API key**           | `Authorization: Bearer gft_<prefix>_<secret>`.                                         | Every read under `/api/v1` (profiles, badges, orgs, search).                                                             |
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

## Partner programme

### `POST /api/partner-request`

Public and anonymous; no wallet or session. The application from `/partners`.

| Field     | Required | Type           | Notes                                            |
| --------- | -------- | -------------- | ------------------------------------------------ |
| `name`    | yes      | string         | ≤ 80; the community or org.                      |
| `contact` | yes      | string         | ≤ 200; an email, a handle, or both.               |
| `link`    | no       | string \| null | ≤ 300; must be an absolute `http(s)` URL.         |
| `about`   | yes      | string         | ≤ 1000; who you are and what you would issue.     |

`201 { "id": "…" }`. The row stores only those fields plus a `PENDING` status and
the time -- no IP, wallet or session. Nothing is created automatically and no
email is sent; an admin reads it in the dashboard.

Errors: `400 INVALID_JSON`, `413 PAYLOAD_TOO_LARGE`, `422 VALIDATION_FAILED`,
`429 RATE_LIMITED` (3 per hour per client).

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

## Public API v1

`/api/v1` is the versioned surface for consumers that are not Giftro's own
frontend: directory reads, plus org badge issuance for a key with
`badges:issue`, authenticated with an API key. The path
is the version -- a breaking change ships as `/api/v2`; additive fields and
endpoints do not bump it. Response bodies are the same envelopes as the
unversioned API, and errors keep the one `{ error: { code, message } }` shape.

### Managing keys

A key belongs to exactly one profile and is managed by that profile's wallet
session (`/settings`, or these endpoints). A key can never mint another key.

#### `GET /api/v1/api-keys`

Wallet session.

`200`

```json
{
  "keys": [
    {
      "id": "…",
      "profileId": "…",
      "name": "ci",
      "prefix": "ab12cd34ef56",
      "scopes": ["profiles:read", "badges:read", "orgs:read", "search:read"],
      "lastUsedAt": null,
      "createdAt": "…",
      "revokedAt": null
    }
  ]
}
```

Newest first. The secret and its hash are never in this response.

#### `POST /api/v1/api-keys`

Wallet session.

Request body:

| Field    | Required | Type     | Notes                                                     |
| -------- | -------- | -------- | --------------------------------------------------------- |
| `name`   | yes      | string   | 1–60 chars, unique per profile.                            |
| `scopes` | no       | string[] | Subset of the four scopes; omitted means all of them.      |

`201`

```json
{ "key": "gft_ab12cd34ef56_<64 hex>", "apiKey": { "id": "…", "name": "ci", "prefix": "ab12cd34ef56", "scopes": ["…"], "lastUsedAt": null, "createdAt": "…", "revokedAt": null } }
```

**`key` is returned once.** Only a SHA-256 hash and the public prefix are
stored, so it cannot be recovered -- revoke it and create another.

Errors: `401 UNAUTHORIZED`, `409 ALREADY_EXISTS` (name), `422 VALIDATION_FAILED`,
`400 INVALID_JSON`, `413 PAYLOAD_TOO_LARGE`.

#### `DELETE /api/v1/api-keys/:id`

Wallet session. `204`, including for a key that was already revoked. A key
belonging to another profile is `403 FORBIDDEN`; an unknown id is `404`.

### Authenticating

```bash
curl -H "Authorization: Bearer $GIFTRO_API_KEY" \
     https://giftro.fun/api/v1/profiles/niraj
```

A missing key, a malformed one, an unknown prefix and a revoked key all answer
the same `401 UNAUTHORIZED` (with `WWW-Authenticate: Bearer`), so the response
cannot be used to tell which keys exist.

### Scopes

| Scope           | Grants                                                    |
| --------------- | --------------------------------------------------------- |
| `profiles:read` | The profile list and one profile's sheet.                  |
| `badges:read`   | A profile's badge wall and one public badge.               |
| `orgs:read`     | The org list and one org's detail.                         |
| `search:read`   | Directory search.                                         |
| `badges:issue`  | Issue a badge as an org you own or belong to (the one write). |

A key created without `scopes` gets the four read scopes and **not**
`badges:issue`, so a key never gains the power to write by omission. Ask for it
explicitly: `{ "name": "issuer", "scopes": ["badges:issue"] }`. A valid key
without the scope an endpoint needs is `403 FORBIDDEN`.

### Rate limits (F-122)

| Tier        | Who                         | Limit / window  |
| ----------- | --------------------------- | --------------- |
| `ANONYMOUS` | No valid key, per client IP | 30 / min         |
| `STANDARD`  | Key on a `USER` profile     | 120 / min        |
| `PARTNER`   | Key on an `ORG` profile     | 600 / min        |

Every v1 response carries `x-ratelimit-limit` and `x-ratelimit-remaining`; a
`429 RATE_LIMITED` adds `retry-after`. The counters live in the `SESSION` KV
namespace, so the same two caveats as the IP limits above apply (a concurrent
burst can undercount, and colos do not share a window yet), and a KV outage
fails open. The limit is checked before the scope, so a throttled key learns
nothing about what it could have read.

### Endpoints

All of these require `Authorization: Bearer …` and the scope in brackets.

#### `GET /api/v1/profiles` [profiles:read]

Query: `kind` (`USER` | `ORG`), `q`, `page` (**0-based**, default 0), `pageSize`
(1–100, default 50). `200 { "profiles": [ … ], "total": 123 }`, newest first.

#### `GET /api/v1/profiles/:handle` [profiles:read]

`200` with the full `Profile`, or `404`.

#### `GET /api/v1/profiles/:handle/badges` [badges:read]

`200 { "badges": [ … ] }` -- claimed, non-revoked badges only, as the sheet
renders them (`id`, `kind`, `name`, `issuerHandle`, `issuerVerified`, `issuedAt`).
No claim code is ever present.

#### `GET /api/v1/badges/:id` [badges:read]

`200` with the public badge detail (`PublicBadge`), or `404`. The claim code is
not part of it.

#### `GET /api/v1/orgs` [orgs:read]

`GET /api/v1/profiles?kind=ORG` with the same query parameters and envelope.

#### `GET /api/v1/orgs/:handle` [orgs:read]

`200`

```json
{ "profile": { … }, "verified": true, "badges": [{ "id": "…", "kind": "MEMBERSHIP", "templateName": "CORE", "recipientHandle": "niraj", "recipientDisplayName": "Niraj", "status": "CLAIMED", "issuedAt": "…" }] }
```

`404` unless the handle exists **and** is an `ORG`. The badge rows are a public
projection: no claim codes, notes, wallets or mint addresses.

#### `POST /api/v1/orgs/:handle/badges` [badges:issue]

Issue one badge as the org. This is the console's issuance behind a bearer key,
not a second implementation: same body, same validation, same template
ownership check, same recipient resolution, same `badge.issued` webhook.

The key must belong to the org, to the wallet that owns it, or to an invited org
member whose role is not `VIEWER`. A key for any other profile is `403`, even
with the scope.

Request body:

```json
{ "templateId": "…", "recipient": "niraj", "note": "optional, private" }
```

`recipient` is a handle, `@handle`, a base58 wallet, or `wallet:` / `handle:` to
force which one an ambiguous value means.

`201`

```json
{
  "id": "…",
  "templateId": "…",
  "issuerProfileId": "…",
  "recipientProfileId": "…",
  "recipientWallet": "…",
  "status": "CLAIMED",
  "claimCode": null,
  "note": null,
  "issuedAt": "…",
  "claimedAt": "…",
  "revokedAt": null
}
```

A handle recipient is attached to that profile immediately (`CLAIMED`). A bare
wallet with no profile waits as `PENDING` with a `claimCode`; deliver that code
to the recipient privately, since it is the shortcut to their pending badge.
Either way the recipient's `rev` moves and the existing `badge.issued` event is
enqueued for the org's webhooks.

Errors: `401 UNAUTHORIZED`, `403 FORBIDDEN` (scope, org, or viewer role),
`404 NOT_FOUND` (org or template), `409 ALREADY_ISSUED`, `422 VALIDATION_FAILED`
(`templateId`, `recipient`, `note`), `400 INVALID_JSON`, `413
PAYLOAD_TOO_LARGE`, `429 RATE_LIMITED`.

#### `GET /api/v1/search` [search:read]

Same parameters (`q`, `kind`, `sort`, `page` **1-based**, `pageSize`) and the
same `{ results, total, page, pageSize, pageCount }` envelope as `/api/search`.

---

## Webhooks

A webhook pushes a profile's events to your endpoint. Subscriptions belong to a
profile and are managed by its wallet session; deliveries are signed so the
receiver can prove they came from Giftro.

### Managing subscriptions

#### `GET /api/v1/webhooks`

Wallet session. `200 { "webhooks": [{ "id", "profileId", "url", "events", "active", "createdAt" }] }`.
The signing secret is not included.

#### `POST /api/v1/webhooks`

Wallet session.

| Field    | Required | Type     | Notes                                                          |
| -------- | -------- | -------- | -------------------------------------------------------------- |
| `url`    | yes      | string   | http(s), ≤ 2048. https in production; loopback/private hosts refused. |
| `events` | no       | string[] | Subset of `badge.issued`, `profile.updated`; omitted means both. |
| `secret` | no       | string   | 16–128 chars. Omitted means Giftro generates one.               |

`201 { "webhook": { … }, "secret": "whsec_…" }` -- **the secret is shown once**,
whether you chose it or not. At most 10 subscriptions per profile.

Errors: `401`, `422 VALIDATION_FAILED` (`url`, `events`, `secret`, or
`webhooks: TOO_MANY_ITEMS`).

#### `DELETE /api/v1/webhooks/:id`

Wallet session. `204`, and its queued and delivered rows go with it. `403` for
another profile's subscription, `404` for an unknown id.

### Events

| Event             | When                                              | `data`                                                              |
| ----------------- | ------------------------------------------------- | ------------------------------------------------------------------- |
| `badge.issued`    | An org issues a badge (console, batch or `/api/v1`). | `issuer`, `template`, `badge` -- public fields, never the claim code. |
| `profile.updated` | A profile PATCH actually changed something.        | `profile` -- the updated public profile.                              |

Every payload is

```json
{
  "id": "evt_…",
  "type": "badge.issued",
  "createdAt": "2026-12-13T12:00:00.000Z",
  "data": { "…": "…" }
}
```

`id` is unique per event and is what a receiver should dedupe on.

### Signing (F-125)

Each delivery carries:

| Header             | Value                                                        |
| ------------------ | ------------------------------------------------------------ |
| `x-giftro-event`   | The event name, e.g. `badge.issued`.                          |
| `x-giftro-delivery`| The outbox row id -- distinct per attempt target, not per retry. |
| `x-giftro-signature` | `t=<unix seconds>,v1=<hex HMAC-SHA256>`                     |

The signed string is `<t>.<raw body>`: the timestamp, a literal dot, then the
exact bytes that were POSTed. The HMAC key is the subscription's secret.

Verify by (1) parsing the header, (2) rejecting a timestamp more than **300
seconds** from now, (3) recomputing over the body you received -- never over
re-serialised JSON -- and (4) comparing the hex in constant time.

```ts
async function verifyGiftroSignature(secret: string, body: string, header: string) {
  const parts = Object.fromEntries(header.split(',').map((part) => part.split('=')))
  const timestamp = Number(parts.t)
  if (!timestamp || Math.abs(Date.now() / 1000 - timestamp) > 300) return false

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${body}`))
  const hex = Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, '0')).join('')
  // Compare `hex` with parts.v1 in constant time in production code.
  return hex === parts.v1
}
```

### Delivery and retries

- An event is written to an outbox in the same request as the change that
  caused it. It survives a crash; it is not lost because the response was.
- Delivery runs **after** the response, via `waitUntil`, so a slow receiver
  never slows or fails the issuance that triggered it. That is a best-effort
  guarantee, not exactly-once: a receiver may see an event more than once
  (dedupe on `id`), and ordering between events is not guaranteed.
- One attempt: POST the stored bytes, 5-second timeout, success on any 2xx
  (after redirects). A non-2xx or a network error is recorded as `HTTP <status>`
  or `NETWORK` and the delivery stays pending.
- Up to **5 attempts**, then the delivery is `FAILED` and kept for inspection.
  There is no cron: a retry happens on the next drain, i.e. the next event
  emitted by that profile. A quiet profile retries late rather than never.
- The payload is stored and sent verbatim, so the signature always matches the
  bytes the receiver got.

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

[`openapi.yaml`](./openapi.yaml) is a hand-maintained skeleton for the public
JSON surface: the unversioned routes plus `/api/v1`. It deliberately omits:

- everything under `/api/admin/*` (Access-gated, not public);
- the org console and badge claim routes under `/api/org/*` and the
  session-gated half of `/api/badge/*`;
- `POST /api/upload` (multipart, not JSON);
- `GET /api/og/:handle.png` and `GET /media/:key` (binary responses);
- the cookie side effects of the auth routes (documented above, not
  expressible in the spec).
