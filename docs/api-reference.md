# Giftro API reference

<!-- Generated from docs/openapi.yaml by `bun run docs:api`. Do not edit by
     hand: change the spec and regenerate. `--check` fails when this is stale. -->

**Giftro API** v0.0.0 · OpenAPI 3.1.0

A skeleton of the public JSON API. The API is unversioned; this document is
a reference, not a release number.

Every route is same-origin and unauthenticated unless it says otherwise.
Session-authenticated routes use the `giftro-session` cookie set by
`POST /api/auth/verify`. Admin routes (`/api/admin/*`, Cloudflare Access),
multipart uploads (`POST /api/upload`) and binary responses
(`GET /api/og/{handle}.png`, `GET /media/{key}`) are documented in
`docs/api.md` but are not part of this document.

Errors share one envelope: `{ "error": { "code", "message", "fields"? } }`.

## Servers

| URL                     | Description       |
| ----------------------- | ----------------- |
| `https://giftro.fun`    | Production        |
| `http://localhost:4321` | Local development |

## Authentication

| Scheme          | Type   | Where                          | Description                                                                                                                                                                 |
| --------------- | ------ | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `walletSession` | apiKey | cookie `giftro-session`        | The HMAC-signed session cookie set by `POST /api/auth/verify`.                                                                                                              |
| `apiKeyAuth`    | http   | bearer `gft_<prefix>_<secret>` | An API key created at `/settings` or `POST /api/v1/api-keys`. Held in the `Authorization: Bearer …` header. The secret is shown once, at creation; only its hash is stored. |

## Contents

- [Auth](#auth) (4)
- [Profiles](#profiles) (9)
- [Discovery](#discovery) (2)
- [Minting](#minting) (2)
- [Orgs](#orgs) (1)
- [Partners](#partners) (1)
- [Account](#account) (2)
- [Analytics](#analytics) (2)
- [Artifacts](#artifacts) (2)
- [Public API v1](#public-api-v1) (8)
- [Developer](#developer) (6)
- [Schemas](#schemas)

## Auth

SIWS sign-in and the session cookie.

### `POST /api/auth/nonce`

**Issue a sign-in nonce**

`issueAuthNonce` · auth: none · tags: Auth

Returns a nonce and stamps it in the `giftro-nonce` cookie. The wallet
signs a SIWS message containing it and posts the result to
`/api/auth/verify`.

| Status | Meaning                                                   | Body                                     |
| ------ | --------------------------------------------------------- | ---------------------------------------- |
| `200`  | The nonce, when it was issued, and the nonce cookie.      | [`NonceResponse`](#schema-nonceresponse) |
| `429`  | Too many requests from this client in the current window. | [`ErrorEnvelope`](#schema-errorenvelope) |

### `POST /api/auth/verify`

**Verify a signed SIWS message and start a session**

`verifyAuthSignature` · auth: none · tags: Auth

On success, clears the nonce cookie and sets the `giftro-session`
cookie. `profile` is null when the wallet has no profile yet.

**Request body** (required)

- `application/json` → [`VerifyRequest`](#schema-verifyrequest)

| Status | Meaning                                                                               | Body                                       |
| ------ | ------------------------------------------------------------------------------------- | ------------------------------------------ |
| `200`  | The authenticated wallet and the profile it owns, if any.                             | [`VerifyResponse`](#schema-verifyresponse) |
| `400`  | Malformed JSON body, or a required field missing or too long.                         | [`ErrorEnvelope`](#schema-errorenvelope)   |
| `401`  | No valid wallet session or API key on the request.                                    | [`ErrorEnvelope`](#schema-errorenvelope)   |
| `413`  | The request body is over the endpoint's limit (64 KiB of JSON, or 2 MiB for uploads). | [`ErrorEnvelope`](#schema-errorenvelope)   |
| `429`  | Too many requests from this client in the current window.                             | [`ErrorEnvelope`](#schema-errorenvelope)   |

### `GET /api/auth/session`

**Who is signed in, and what they own**

`getAuthSession` · auth: walletSession · tags: Auth

| Status | Meaning                                            | Body                                         |
| ------ | -------------------------------------------------- | -------------------------------------------- |
| `200`  | The session wallet and its profile, or null.       | [`SessionResponse`](#schema-sessionresponse) |
| `401`  | No valid wallet session or API key on the request. | [`ErrorEnvelope`](#schema-errorenvelope)     |

### `POST /api/auth/logout`

**Clear the session cookie**

`logout` · auth: none · tags: Auth

| Status | Meaning                                                  | Body   |
| ------ | -------------------------------------------------------- | ------ |
| `200`  | Always succeeds; there is no server-side session to end. | object |

## Profiles

Sheets, their identity and their quests.

### `POST /api/profile`

**Create a profile for the signed-in wallet**

`createProfile` · auth: walletSession · tags: Profiles

One profile per wallet. The handle is normalised and validated by the
server; the wallet is taken from the session, never the body.

**Request body** (required)

- `application/json` → [`ProfileCreate`](#schema-profilecreate)

| Status | Meaning                                                                                                                                  | Body                                     |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `201`  | The created profile.                                                                                                                     | [`Profile`](#schema-profile)             |
| `400`  | Malformed JSON body, or a required field missing or too long.                                                                            | [`ErrorEnvelope`](#schema-errorenvelope) |
| `401`  | No valid wallet session or API key on the request.                                                                                       | [`ErrorEnvelope`](#schema-errorenvelope) |
| `409`  | A state conflict: handle taken, already has a profile, already decided, asset already recorded, or a mint the chain has not indexed yet. | [`ErrorEnvelope`](#schema-errorenvelope) |
| `413`  | The request body is over the endpoint's limit (64 KiB of JSON, or 2 MiB for uploads).                                                    | [`ErrorEnvelope`](#schema-errorenvelope) |
| `422`  | The body parsed but one or more fields were rejected; `fields` explains which.                                                           | [`ErrorEnvelope`](#schema-errorenvelope) |
| `429`  | Too many requests from this client in the current window.                                                                                | [`ErrorEnvelope`](#schema-errorenvelope) |

### `GET /api/profile/{handle}`

**Read a profile**

`getProfile` · auth: none · tags: Profiles

| Name     | In   | Required | Description                                                                                                              | Schema |
| -------- | ---- | -------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| `handle` | path | yes      | Normalised (NFKC, trimmed, lowercased) but not validated. An unclaimable handle is a 404, exactly like an unclaimed one. | string |

| Status | Meaning           | Body                                     |
| ------ | ----------------- | ---------------------------------------- |
| `200`  | The profile.      | [`Profile`](#schema-profile)             |
| `404`  | No such resource. | [`ErrorEnvelope`](#schema-errorenvelope) |

### `PATCH /api/profile/{handle}`

**Update a profile**

`updateProfile` · auth: walletSession · tags: Profiles

Any subset of the writable fields. `handle` and `kind` are ignored.
An ownerless profile is claimed by the first wallet that patches it.
A non-empty patch bumps `rev`; an empty one does not.

| Name     | In   | Required | Description                                                                                                              | Schema |
| -------- | ---- | -------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| `handle` | path | yes      | Normalised (NFKC, trimmed, lowercased) but not validated. An unclaimable handle is a 404, exactly like an unclaimed one. | string |

**Request body** (required)

- `application/json` → [`ProfilePatch`](#schema-profilepatch)

| Status | Meaning                                                                                                 | Body                                     |
| ------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `200`  | The updated profile.                                                                                    | [`Profile`](#schema-profile)             |
| `400`  | Malformed JSON body, or a required field missing or too long.                                           | [`ErrorEnvelope`](#schema-errorenvelope) |
| `401`  | No valid wallet session or API key on the request.                                                      | [`ErrorEnvelope`](#schema-errorenvelope) |
| `403`  | Authenticated, but not allowed to act on this resource (wrong wallet, or an API key without the scope). | [`ErrorEnvelope`](#schema-errorenvelope) |
| `404`  | No such resource.                                                                                       | [`ErrorEnvelope`](#schema-errorenvelope) |
| `413`  | The request body is over the endpoint's limit (64 KiB of JSON, or 2 MiB for uploads).                   | [`ErrorEnvelope`](#schema-errorenvelope) |
| `422`  | The body parsed but one or more fields were rejected; `fields` explains which.                          | [`ErrorEnvelope`](#schema-errorenvelope) |

### `DELETE /api/profile/{handle}`

**Delete a profile**

`deleteProfile` · auth: walletSession · tags: Profiles

Cascades to quests, analytics and the account email; revokes every
session for the wallet.

| Name     | In   | Required | Description                                                                                                              | Schema |
| -------- | ---- | -------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| `handle` | path | yes      | Normalised (NFKC, trimmed, lowercased) but not validated. An unclaimable handle is a 404, exactly like an unclaimed one. | string |

| Status | Meaning                                                                                                 | Body                                     |
| ------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `204`  | Deleted.                                                                                                |                                          |
| `401`  | No valid wallet session or API key on the request.                                                      | [`ErrorEnvelope`](#schema-errorenvelope) |
| `403`  | Authenticated, but not allowed to act on this resource (wrong wallet, or an API key without the scope). | [`ErrorEnvelope`](#schema-errorenvelope) |
| `404`  | No such resource.                                                                                       | [`ErrorEnvelope`](#schema-errorenvelope) |

### `GET /api/profile/{handle}/quests`

**List a profile's quests**

`listQuests` · auth: none · tags: Profiles

| Name     | In   | Required | Description                                                                                                              | Schema |
| -------- | ---- | -------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| `handle` | path | yes      | Normalised (NFKC, trimmed, lowercased) but not validated. An unclaimable handle is a 404, exactly like an unclaimed one. | string |

| Status | Meaning                                                 | Body                                     |
| ------ | ------------------------------------------------------- | ---------------------------------------- |
| `200`  | Quests ordered pinned first, then by sort and creation. | array of [`Quest`](#schema-quest)        |
| `404`  | No such resource.                                       | [`ErrorEnvelope`](#schema-errorenvelope) |

### `POST /api/profile/{handle}/quests`

**Add a quest**

`createQuest` · auth: walletSession · tags: Profiles

Bumps the owning profile's `rev` in the same transaction.

| Name     | In   | Required | Description                                                                                                              | Schema |
| -------- | ---- | -------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| `handle` | path | yes      | Normalised (NFKC, trimmed, lowercased) but not validated. An unclaimable handle is a 404, exactly like an unclaimed one. | string |

**Request body** (required)

- `application/json` → [`QuestCreate`](#schema-questcreate)

| Status | Meaning                                                                                                 | Body                                     |
| ------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `201`  | The created quest.                                                                                      | [`Quest`](#schema-quest)                 |
| `400`  | Malformed JSON body, or a required field missing or too long.                                           | [`ErrorEnvelope`](#schema-errorenvelope) |
| `401`  | No valid wallet session or API key on the request.                                                      | [`ErrorEnvelope`](#schema-errorenvelope) |
| `403`  | Authenticated, but not allowed to act on this resource (wrong wallet, or an API key without the scope). | [`ErrorEnvelope`](#schema-errorenvelope) |
| `404`  | No such resource.                                                                                       | [`ErrorEnvelope`](#schema-errorenvelope) |
| `413`  | The request body is over the endpoint's limit (64 KiB of JSON, or 2 MiB for uploads).                   | [`ErrorEnvelope`](#schema-errorenvelope) |
| `422`  | The body parsed but one or more fields were rejected; `fields` explains which.                          | [`ErrorEnvelope`](#schema-errorenvelope) |

### `GET /api/quest/{id}`

**Read a quest**

`getQuest` · auth: none · tags: Profiles

| Name | In   | Required | Description                             | Schema |
| ---- | ---- | -------- | --------------------------------------- | ------ |
| `id` | path | yes      | The quest's opaque server-generated id. | string |

| Status | Meaning           | Body                                     |
| ------ | ----------------- | ---------------------------------------- |
| `200`  | The quest.        | [`Quest`](#schema-quest)                 |
| `404`  | No such resource. | [`ErrorEnvelope`](#schema-errorenvelope) |

### `PATCH /api/quest/{id}`

**Update a quest**

`updateQuest` · auth: walletSession · tags: Profiles

Any subset of the quest fields; a non-empty patch bumps the profile's `rev`.

| Name | In   | Required | Description                             | Schema |
| ---- | ---- | -------- | --------------------------------------- | ------ |
| `id` | path | yes      | The quest's opaque server-generated id. | string |

**Request body** (required)

- `application/json` → [`QuestPatch`](#schema-questpatch)

| Status | Meaning                                                                                                 | Body                                     |
| ------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `200`  | The updated quest.                                                                                      | [`Quest`](#schema-quest)                 |
| `400`  | Malformed JSON body, or a required field missing or too long.                                           | [`ErrorEnvelope`](#schema-errorenvelope) |
| `401`  | No valid wallet session or API key on the request.                                                      | [`ErrorEnvelope`](#schema-errorenvelope) |
| `403`  | Authenticated, but not allowed to act on this resource (wrong wallet, or an API key without the scope). | [`ErrorEnvelope`](#schema-errorenvelope) |
| `404`  | No such resource.                                                                                       | [`ErrorEnvelope`](#schema-errorenvelope) |
| `413`  | The request body is over the endpoint's limit (64 KiB of JSON, or 2 MiB for uploads).                   | [`ErrorEnvelope`](#schema-errorenvelope) |
| `422`  | The body parsed but one or more fields were rejected; `fields` explains which.                          | [`ErrorEnvelope`](#schema-errorenvelope) |

### `DELETE /api/quest/{id}`

**Delete a quest**

`deleteQuest` · auth: walletSession · tags: Profiles

Bumps the owning profile's `rev` before deleting.

| Name | In   | Required | Description                             | Schema |
| ---- | ---- | -------- | --------------------------------------- | ------ |
| `id` | path | yes      | The quest's opaque server-generated id. | string |

| Status | Meaning                                                                                                 | Body                                     |
| ------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `204`  | Deleted.                                                                                                |                                          |
| `401`  | No valid wallet session or API key on the request.                                                      | [`ErrorEnvelope`](#schema-errorenvelope) |
| `403`  | Authenticated, but not allowed to act on this resource (wrong wallet, or an API key without the scope). | [`ErrorEnvelope`](#schema-errorenvelope) |
| `404`  | No such resource.                                                                                       | [`ErrorEnvelope`](#schema-errorenvelope) |

## Discovery

Search and handle availability.

### `GET /api/search`

**Search profiles**

`searchProfiles` · auth: none · tags: Discovery

Unions an FTS5 match over handle, display name, title and bio with a
handle-prefix scan. `total` is independent of the page.

| Name       | In    | Required | Description                                          | Schema                                                                |
| ---------- | ----- | -------- | ---------------------------------------------------- | --------------------------------------------------------------------- |
| `q`        | query | no       | Truncated to 100 characters. Empty means no results. | string · default `""`                                                 |
| `kind`     | query | no       |                                                      | string · enum `ALL`, `USER`, `ORG` · default `"ALL"`                  |
| `sort`     | query | no       |                                                      | string · enum `relevance`, `newest`, `handle` · default `"relevance"` |
| `page`     | query | no       |                                                      | integer · default `1` · min 1 · max 1000                              |
| `pageSize` | query | no       |                                                      | integer · default `8` · min 1 · max 50                                |

| Status | Meaning                                                                        | Body                                       |
| ------ | ------------------------------------------------------------------------------ | ------------------------------------------ |
| `200`  | One page of matching profiles.                                                 | [`SearchResponse`](#schema-searchresponse) |
| `422`  | The body parsed but one or more fields were rejected; `fields` explains which. | [`ErrorEnvelope`](#schema-errorenvelope)   |
| `429`  | Too many requests from this client in the current window.                      | [`ErrorEnvelope`](#schema-errorenvelope)   |

### `GET /api/handle/{handle}`

**Check a handle**

`checkHandle` · auth: none · tags: Discovery

Always 200; an invalid handle is reported in the body, not as an error.

| Name     | In   | Required | Description                                                                                                              | Schema |
| -------- | ---- | -------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| `handle` | path | yes      | Normalised (NFKC, trimmed, lowercased) but not validated. An unclaimable handle is a 404, exactly like an unclaimed one. | string |

| Status | Meaning                                    | Body                                 |
| ------ | ------------------------------------------ | ------------------------------------ |
| `200`  | Whether the handle is valid and available. | [`HandleCheck`](#schema-handlecheck) |

## Minting

Soulbound mint quoting and recording.

### `GET /api/mint/quote`

**Quote a mint donation**

`getMintQuote` · auth: none · tags: Minting

Prices the tiers server-side from the SOL/USD feed. `expiresAt` is Unix
seconds; the client should re-fetch when it lapses.

| Status | Meaning                                                                            | Body                                     |
| ------ | ---------------------------------------------------------------------------------- | ---------------------------------------- |
| `200`  | The priced menu.                                                                   | [`MintQuote`](#schema-mintquote)         |
| `429`  | Too many requests from this client in the current window.                          | [`ErrorEnvelope`](#schema-errorenvelope) |
| `503`  | Minting is not configured, the price feed is down, or Solana could not be reached. | [`ErrorEnvelope`](#schema-errorenvelope) |

### `POST /api/mint/{handle}`

**Record a verified mint**

`recordMint` · auth: walletSession · tags: Minting

Send `{}` to reconcile against the chain (look for an asset owned by
this wallet whose metadata URI matches the profile), or a claim naming
one asset, signature and donation. The chain decides either way.

| Name     | In   | Required | Description                                                                                                              | Schema |
| -------- | ---- | -------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| `handle` | path | yes      | Normalised (NFKC, trimmed, lowercased) but not validated. An unclaimable handle is a 404, exactly like an unclaimed one. | string |

**Request body** (required)

- `application/json` → [`MintRequest`](#schema-mintrequest)

| Status | Meaning                                                                                                                                  | Body                                     |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `200`  | Already minted (a retry, a second tab, or a lost race).                                                                                  | [`Profile`](#schema-profile)             |
| `201`  | The mint was verified and recorded.                                                                                                      | [`Profile`](#schema-profile)             |
| `400`  | Malformed JSON body, or a required field missing or too long.                                                                            | [`ErrorEnvelope`](#schema-errorenvelope) |
| `401`  | No valid wallet session or API key on the request.                                                                                       | [`ErrorEnvelope`](#schema-errorenvelope) |
| `403`  | Authenticated, but not allowed to act on this resource (wrong wallet, or an API key without the scope).                                  | [`ErrorEnvelope`](#schema-errorenvelope) |
| `404`  | No such resource.                                                                                                                        | [`ErrorEnvelope`](#schema-errorenvelope) |
| `409`  | A state conflict: handle taken, already has a profile, already decided, asset already recorded, or a mint the chain has not indexed yet. | [`ErrorEnvelope`](#schema-errorenvelope) |
| `413`  | The request body is over the endpoint's limit (64 KiB of JSON, or 2 MiB for uploads).                                                    | [`ErrorEnvelope`](#schema-errorenvelope) |
| `422`  | The body parsed but one or more fields were rejected; `fields` explains which.                                                           | [`ErrorEnvelope`](#schema-errorenvelope) |
| `502`  | An upstream (GitHub, Solana) gave an answer this API could not use.                                                                      | [`ErrorEnvelope`](#schema-errorenvelope) |
| `503`  | Minting is not configured, the price feed is down, or Solana could not be reached.                                                       | [`ErrorEnvelope`](#schema-errorenvelope) |

## Orgs

Organisation handle requests.

### `POST /api/org-request`

**Request an organisation handle**

`createOrgRequest` · auth: walletSession · tags: Orgs

Exactly a profile-create body with `kind: ORG`, plus `contact` and
`note`. A handle already held by someone else is accepted on purpose.

**Request body** (required)

- `application/json` → [`OrgRequestCreate`](#schema-orgrequestcreate)

| Status | Meaning                                                                               | Body                                     |
| ------ | ------------------------------------------------------------------------------------- | ---------------------------------------- |
| `201`  | The stored request.                                                                   | [`OrgRequest`](#schema-orgrequest)       |
| `400`  | Malformed JSON body, or a required field missing or too long.                         | [`ErrorEnvelope`](#schema-errorenvelope) |
| `401`  | No valid wallet session or API key on the request.                                    | [`ErrorEnvelope`](#schema-errorenvelope) |
| `413`  | The request body is over the endpoint's limit (64 KiB of JSON, or 2 MiB for uploads). | [`ErrorEnvelope`](#schema-errorenvelope) |
| `422`  | The body parsed but one or more fields were rejected; `fields` explains which.        | [`ErrorEnvelope`](#schema-errorenvelope) |

## Partners

The public partner programme application.

### `POST /api/partner-request`

**Apply to the partner programme**

`createPartnerRequest` · auth: none · tags: Partners

Public and anonymous: no wallet is needed to ask to work with us. The
application is stored for an admin to read; nothing is created
automatically and no email is sent. Rate-limited per client.

**Request body** (required)

- `application/json` → [`PartnerRequestCreate`](#schema-partnerrequestcreate)

| Status | Meaning                                                                               | Body                                     |
| ------ | ------------------------------------------------------------------------------------- | ---------------------------------------- |
| `201`  | The stored application's id.                                                          | object                                   |
| `400`  | Malformed JSON body, or a required field missing or too long.                         | [`ErrorEnvelope`](#schema-errorenvelope) |
| `413`  | The request body is over the endpoint's limit (64 KiB of JSON, or 2 MiB for uploads). | [`ErrorEnvelope`](#schema-errorenvelope) |
| `422`  | The body parsed but one or more fields were rejected; `fields` explains which.        | [`ErrorEnvelope`](#schema-errorenvelope) |
| `429`  | Too many requests from this client in the current window.                             | [`ErrorEnvelope`](#schema-errorenvelope) |

## Account

The signed-in wallet's own settings.

### `PATCH /api/account/email`

**Set or clear the contact email**

`updateAccountEmail` · auth: walletSession · tags: Account

Resolves the profile from the session wallet. `null` or `""` clears it.

**Request body** (required)

- `application/json` → [`EmailUpdate`](#schema-emailupdate)

| Status | Meaning                                                                               | Body                                     |
| ------ | ------------------------------------------------------------------------------------- | ---------------------------------------- |
| `200`  | The stored address, or null after clearing.                                           | [`EmailResponse`](#schema-emailresponse) |
| `400`  | Malformed JSON body, or a required field missing or too long.                         | [`ErrorEnvelope`](#schema-errorenvelope) |
| `401`  | No valid wallet session or API key on the request.                                    | [`ErrorEnvelope`](#schema-errorenvelope) |
| `404`  | No such resource.                                                                     | [`ErrorEnvelope`](#schema-errorenvelope) |
| `413`  | The request body is over the endpoint's limit (64 KiB of JSON, or 2 MiB for uploads). | [`ErrorEnvelope`](#schema-errorenvelope) |
| `422`  | The body parsed but one or more fields were rejected; `fields` explains which.        | [`ErrorEnvelope`](#schema-errorenvelope) |

### `POST /api/import/github`

**Import public data from GitHub**

`importGitHub` · auth: walletSession · tags: Account

The body is only a username; every returned field came from GitHub.

**Request body** (required)

- `application/json` → object

| Status | Meaning                                                                               | Body                                     |
| ------ | ------------------------------------------------------------------------------------- | ---------------------------------------- |
| `200`  | The mapped public profile.                                                            | [`GitHubImport`](#schema-githubimport)   |
| `400`  | Malformed JSON body, or a required field missing or too long.                         | [`ErrorEnvelope`](#schema-errorenvelope) |
| `401`  | No valid wallet session or API key on the request.                                    | [`ErrorEnvelope`](#schema-errorenvelope) |
| `404`  | No such resource.                                                                     | [`ErrorEnvelope`](#schema-errorenvelope) |
| `413`  | The request body is over the endpoint's limit (64 KiB of JSON, or 2 MiB for uploads). | [`ErrorEnvelope`](#schema-errorenvelope) |
| `422`  | The body parsed but one or more fields were rejected; `fields` explains which.        | [`ErrorEnvelope`](#schema-errorenvelope) |
| `429`  | Too many requests from this client in the current window.                             | [`ErrorEnvelope`](#schema-errorenvelope) |
| `502`  | An upstream (GitHub, Solana) gave an answer this API could not use.                   | [`ErrorEnvelope`](#schema-errorenvelope) |

## Analytics

The privacy-preserving view beacon and its owner-only summary.

### `GET /api/profile/{handle}/analytics`

**Read a profile's analytics**

`getProfileAnalytics` · auth: walletSession · tags: Analytics

Owner only. An ownerless profile is 403; a read never claims it.

| Name     | In   | Required | Description                                                                                                              | Schema |
| -------- | ---- | -------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| `handle` | path | yes      | Normalised (NFKC, trimmed, lowercased) but not validated. An unclaimable handle is a 404, exactly like an unclaimed one. | string |

| Status | Meaning                                                                                                 | Body                                           |
| ------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `200`  | Aggregates only; no visitor hash is ever returned.                                                      | [`AnalyticsSummary`](#schema-analyticssummary) |
| `401`  | No valid wallet session or API key on the request.                                                      | [`ErrorEnvelope`](#schema-errorenvelope)       |
| `403`  | Authenticated, but not allowed to act on this resource (wrong wallet, or an API key without the scope). | [`ErrorEnvelope`](#schema-errorenvelope)       |
| `404`  | No such resource.                                                                                       | [`ErrorEnvelope`](#schema-errorenvelope)       |

### `POST /api/analytics/event`

**Record a sheet view or link click**

`recordAnalyticsEvent` · auth: none · tags: Analytics

A fire-and-forget beacon. It answers 204 for success, for a bot or
missing user agent, for an unknown handle and for a deployment with no
analytics salt -- deliberately indistinguishable.

**Request body** (required)

- `application/json` → [`AnalyticsEventRequest`](#schema-analyticseventrequest)

| Status | Meaning                                                                               | Body                                     |
| ------ | ------------------------------------------------------------------------------------- | ---------------------------------------- |
| `204`  | Accepted, ignored, or deduped -- the caller cannot tell.                              |                                          |
| `400`  | Malformed JSON body, or a required field missing or too long.                         | [`ErrorEnvelope`](#schema-errorenvelope) |
| `413`  | The request body is over the endpoint's limit (64 KiB of JSON, or 2 MiB for uploads). | [`ErrorEnvelope`](#schema-errorenvelope) |
| `422`  | The body parsed but one or more fields were rejected; `fields` explains which.        | [`ErrorEnvelope`](#schema-errorenvelope) |

## Artifacts

Public documents generated from a profile.

### `GET /api/oembed`

**oEmbed payload for a sheet**

`getOembed` · auth: none · tags: Artifacts

`url` must be this origin's sheet (`/{handle}`) or widget
(`/embed/{handle}`). `maxwidth`/`maxheight` can only shrink the default
480x640. Success carries `access-control-allow-origin: *`.

| Name        | In    | Required | Description                                     | Schema               |
| ----------- | ----- | -------- | ----------------------------------------------- | -------------------- |
| `url`       | query | yes      |                                                 | string (uri)         |
| `format`    | query | no       | Only `json` is supported; anything else is 501. | string · enum `json` |
| `maxwidth`  | query | no       |                                                 | integer · min 1      |
| `maxheight` | query | no       |                                                 | integer · min 1      |

| Status | Meaning                                                       | Body                                     |
| ------ | ------------------------------------------------------------- | ---------------------------------------- |
| `200`  | The oEmbed payload.                                           | [`OembedPayload`](#schema-oembedpayload) |
| `400`  | Malformed JSON body, or a required field missing or too long. | [`ErrorEnvelope`](#schema-errorenvelope) |
| `404`  | No such resource.                                             | [`ErrorEnvelope`](#schema-errorenvelope) |
| `501`  | A representation other than JSON was asked for.               | string                                   |

### `GET /api/metadata/{id}.json`

**Mint metadata for a profile**

`getMintMetadata` · auth: none · tags: Artifacts

Keyed by profile id because a minted asset stores this URL permanently
and org approval can rename a handle.

| Name | In   | Required | Description                     | Schema |
| ---- | ---- | -------- | ------------------------------- | ------ |
| `id` | path | yes      | The profile id, not the handle. | string |

| Status | Meaning                | Body                                           |
| ------ | ---------------------- | ---------------------------------------------- |
| `200`  | The metadata document. | [`MetadataDocument`](#schema-metadatadocument) |
| `404`  | No such resource.      | [`ErrorEnvelope`](#schema-errorenvelope)       |

## Public API v1

The versioned, API-key-authenticated surface under `/api/v1`: reads for
the directory, and org badge issuance for a key holding `badges:issue`.
Every operation here needs `Authorization: Bearer gft_<prefix>_<secret>`
and a scope, and is metered per key.

### `GET /api/v1/profiles`

**List profiles**

`v1ListProfiles` · auth: apiKeyAuth · tags: Public API v1

Newest first. Requires the `profiles:read` scope.

| Name       | In    | Required | Description                                 | Schema                                   |
| ---------- | ----- | -------- | ------------------------------------------- | ---------------------------------------- |
| `kind`     | query | no       |                                             | [`ProfileKind`](#schema-profilekind)     |
| `q`        | query | no       | Matches handle, display name or comms text. | string                                   |
| `page`     | query | no       | 0-based, unlike `/api/search`.              | integer · default `0` · min 0            |
| `pageSize` | query | no       |                                             | integer · default `50` · min 1 · max 100 |

| Status | Meaning                                                                                                 | Body                                     |
| ------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `200`  | One page of profiles.                                                                                   | [`ProfileList`](#schema-profilelist)     |
| `401`  | No valid wallet session or API key on the request.                                                      | [`ErrorEnvelope`](#schema-errorenvelope) |
| `403`  | Authenticated, but not allowed to act on this resource (wrong wallet, or an API key without the scope). | [`ErrorEnvelope`](#schema-errorenvelope) |
| `422`  | The body parsed but one or more fields were rejected; `fields` explains which.                          | [`ErrorEnvelope`](#schema-errorenvelope) |
| `429`  | Too many requests from this client in the current window.                                               | [`ErrorEnvelope`](#schema-errorenvelope) |

### `GET /api/v1/profiles/{handle}`

**Read a profile**

`v1GetProfile` · auth: apiKeyAuth · tags: Public API v1

Requires the `profiles:read` scope.

| Name     | In   | Required | Description                                                                                                              | Schema |
| -------- | ---- | -------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| `handle` | path | yes      | Normalised (NFKC, trimmed, lowercased) but not validated. An unclaimable handle is a 404, exactly like an unclaimed one. | string |

| Status | Meaning                                                                                                 | Body                                     |
| ------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `200`  | The profile.                                                                                            | [`Profile`](#schema-profile)             |
| `401`  | No valid wallet session or API key on the request.                                                      | [`ErrorEnvelope`](#schema-errorenvelope) |
| `403`  | Authenticated, but not allowed to act on this resource (wrong wallet, or an API key without the scope). | [`ErrorEnvelope`](#schema-errorenvelope) |
| `404`  | No such resource.                                                                                       | [`ErrorEnvelope`](#schema-errorenvelope) |
| `429`  | Too many requests from this client in the current window.                                               | [`ErrorEnvelope`](#schema-errorenvelope) |

### `GET /api/v1/profiles/{handle}/badges`

**List a profile's claimed badges**

`v1ProfileBadges` · auth: apiKeyAuth · tags: Public API v1

Requires the `badges:read` scope. Claimed and non-revoked only; never a claim code.

| Name     | In   | Required | Description                                                                                                              | Schema |
| -------- | ---- | -------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| `handle` | path | yes      | Normalised (NFKC, trimmed, lowercased) but not validated. An unclaimable handle is a 404, exactly like an unclaimed one. | string |

| Status | Meaning                                                                                                 | Body                                     |
| ------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `200`  | The badge wall.                                                                                         | object                                   |
| `401`  | No valid wallet session or API key on the request.                                                      | [`ErrorEnvelope`](#schema-errorenvelope) |
| `403`  | Authenticated, but not allowed to act on this resource (wrong wallet, or an API key without the scope). | [`ErrorEnvelope`](#schema-errorenvelope) |
| `404`  | No such resource.                                                                                       | [`ErrorEnvelope`](#schema-errorenvelope) |
| `429`  | Too many requests from this client in the current window.                                               | [`ErrorEnvelope`](#schema-errorenvelope) |

### `GET /api/v1/badges/{id}`

**Read a public badge**

`v1GetBadge` · auth: apiKeyAuth · tags: Public API v1

Requires the `badges:read` scope. The claim code is not part of this projection.

| Name | In   | Required | Description | Schema |
| ---- | ---- | -------- | ----------- | ------ |
| `id` | path | yes      |             | string |

| Status | Meaning                                                                                                 | Body                                     |
| ------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `200`  | The public badge.                                                                                       | [`PublicBadge`](#schema-publicbadge)     |
| `401`  | No valid wallet session or API key on the request.                                                      | [`ErrorEnvelope`](#schema-errorenvelope) |
| `403`  | Authenticated, but not allowed to act on this resource (wrong wallet, or an API key without the scope). | [`ErrorEnvelope`](#schema-errorenvelope) |
| `404`  | No such resource.                                                                                       | [`ErrorEnvelope`](#schema-errorenvelope) |
| `429`  | Too many requests from this client in the current window.                                               | [`ErrorEnvelope`](#schema-errorenvelope) |

### `GET /api/v1/orgs`

**List organisations**

`v1ListOrgs` · auth: apiKeyAuth · tags: Public API v1

The profile list with `kind` fixed to `ORG`. Requires the `orgs:read` scope.

| Name       | In    | Required | Description | Schema                                   |
| ---------- | ----- | -------- | ----------- | ---------------------------------------- |
| `q`        | query | no       |             | string                                   |
| `page`     | query | no       |             | integer · default `0` · min 0            |
| `pageSize` | query | no       |             | integer · default `50` · min 1 · max 100 |

| Status | Meaning                                                                                                 | Body                                     |
| ------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `200`  | One page of org profiles.                                                                               | [`ProfileList`](#schema-profilelist)     |
| `401`  | No valid wallet session or API key on the request.                                                      | [`ErrorEnvelope`](#schema-errorenvelope) |
| `403`  | Authenticated, but not allowed to act on this resource (wrong wallet, or an API key without the scope). | [`ErrorEnvelope`](#schema-errorenvelope) |
| `429`  | Too many requests from this client in the current window.                                               | [`ErrorEnvelope`](#schema-errorenvelope) |

### `GET /api/v1/orgs/{handle}`

**Read an organisation**

`v1GetOrg` · auth: apiKeyAuth · tags: Public API v1

Requires the `orgs:read` scope. 404 unless the handle is an ORG.

| Name     | In   | Required | Description                                                                                                              | Schema |
| -------- | ---- | -------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| `handle` | path | yes      | Normalised (NFKC, trimmed, lowercased) but not validated. An unclaimable handle is a 404, exactly like an unclaimed one. | string |

| Status | Meaning                                                                                                 | Body                                     |
| ------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `200`  | The org profile, its verified mark and its issued badges.                                               | [`OrgDetail`](#schema-orgdetail)         |
| `401`  | No valid wallet session or API key on the request.                                                      | [`ErrorEnvelope`](#schema-errorenvelope) |
| `403`  | Authenticated, but not allowed to act on this resource (wrong wallet, or an API key without the scope). | [`ErrorEnvelope`](#schema-errorenvelope) |
| `404`  | No such resource.                                                                                       | [`ErrorEnvelope`](#schema-errorenvelope) |
| `429`  | Too many requests from this client in the current window.                                               | [`ErrorEnvelope`](#schema-errorenvelope) |

### `POST /api/v1/orgs/{handle}/badges`

**Issue a badge as the org**

`v1IssueOrgBadge` · auth: apiKeyAuth · tags: Public API v1

Requires the `badges:issue` scope. The key must belong to the org, to
the wallet that owns it, or to an invited org member whose role is not
`VIEWER`. Validation and side effects are the console's: the template
must be the org's own, a handle recipient must exist, a bare wallet waits
as `PENDING` with a claim code, the recipient's `rev` is bumped and the
existing `badge.issued` webhook event is enqueued.

| Name     | In   | Required | Description                                                                                                              | Schema |
| -------- | ---- | -------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| `handle` | path | yes      | Normalised (NFKC, trimmed, lowercased) but not validated. An unclaimable handle is a 404, exactly like an unclaimed one. | string |

**Request body** (required)

- `application/json` → [`BadgeIssueRequest`](#schema-badgeissuerequest)

| Status | Meaning                                                                                                                                  | Body                                     |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `201`  | The issued badge. `claimCode` is non-null only for a `PENDING` issuance -- deliver it to the recipient privately, never in public.       | [`IssuedBadge`](#schema-issuedbadge)     |
| `400`  | Malformed JSON body, or a required field missing or too long.                                                                            | [`ErrorEnvelope`](#schema-errorenvelope) |
| `401`  | No valid wallet session or API key on the request.                                                                                       | [`ErrorEnvelope`](#schema-errorenvelope) |
| `403`  | Authenticated, but not allowed to act on this resource (wrong wallet, or an API key without the scope).                                  | [`ErrorEnvelope`](#schema-errorenvelope) |
| `404`  | No such resource.                                                                                                                        | [`ErrorEnvelope`](#schema-errorenvelope) |
| `409`  | A state conflict: handle taken, already has a profile, already decided, asset already recorded, or a mint the chain has not indexed yet. | [`ErrorEnvelope`](#schema-errorenvelope) |
| `413`  | The request body is over the endpoint's limit (64 KiB of JSON, or 2 MiB for uploads).                                                    | [`ErrorEnvelope`](#schema-errorenvelope) |
| `422`  | The body parsed but one or more fields were rejected; `fields` explains which.                                                           | [`ErrorEnvelope`](#schema-errorenvelope) |
| `429`  | Too many requests from this client in the current window.                                                                                | [`ErrorEnvelope`](#schema-errorenvelope) |

### `GET /api/v1/search`

**Search profiles**

`v1SearchProfiles` · auth: apiKeyAuth · tags: Public API v1

Same parameters and envelope as `/api/search`. Requires the `search:read` scope.

| Name       | In    | Required | Description | Schema                                                                |
| ---------- | ----- | -------- | ----------- | --------------------------------------------------------------------- |
| `q`        | query | no       |             | string · default `""`                                                 |
| `kind`     | query | no       |             | string · enum `ALL`, `USER`, `ORG` · default `"ALL"`                  |
| `sort`     | query | no       |             | string · enum `relevance`, `newest`, `handle` · default `"relevance"` |
| `page`     | query | no       |             | integer · default `1` · min 1 · max 1000                              |
| `pageSize` | query | no       |             | integer · default `8` · min 1 · max 50                                |

| Status | Meaning                                                                                                 | Body                                       |
| ------ | ------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `200`  | One page of matching profiles.                                                                          | [`SearchResponse`](#schema-searchresponse) |
| `401`  | No valid wallet session or API key on the request.                                                      | [`ErrorEnvelope`](#schema-errorenvelope)   |
| `403`  | Authenticated, but not allowed to act on this resource (wrong wallet, or an API key without the scope). | [`ErrorEnvelope`](#schema-errorenvelope)   |
| `422`  | The body parsed but one or more fields were rejected; `fields` explains which.                          | [`ErrorEnvelope`](#schema-errorenvelope)   |
| `429`  | Too many requests from this client in the current window.                                               | [`ErrorEnvelope`](#schema-errorenvelope)   |

## Developer

API keys and webhooks for the signed-in profile. Managed with the wallet
session cookie, never with a bearer key.

### `GET /api/v1/api-keys`

**List this profile's API keys**

`listApiKeys` · auth: walletSession · tags: Developer

The secret and its hash are never returned.

| Status | Meaning                                            | Body                                     |
| ------ | -------------------------------------------------- | ---------------------------------------- |
| `200`  | Keys, newest first.                                | [`ApiKeyList`](#schema-apikeylist)       |
| `401`  | No valid wallet session or API key on the request. | [`ErrorEnvelope`](#schema-errorenvelope) |
| `404`  | No such resource.                                  | [`ErrorEnvelope`](#schema-errorenvelope) |

### `POST /api/v1/api-keys`

**Create an API key**

`createApiKey` · auth: walletSession · tags: Developer

The `key` in the response is the only copy that will ever exist: only
its hash is stored. A key cannot create another key -- this route needs
the wallet session.

**Request body** (required)

- `application/json` → [`ApiKeyCreate`](#schema-apikeycreate)

| Status | Meaning                                                                                                                                  | Body                                     |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `201`  | The key, once, and its row.                                                                                                              | [`ApiKeyCreated`](#schema-apikeycreated) |
| `400`  | Malformed JSON body, or a required field missing or too long.                                                                            | [`ErrorEnvelope`](#schema-errorenvelope) |
| `401`  | No valid wallet session or API key on the request.                                                                                       | [`ErrorEnvelope`](#schema-errorenvelope) |
| `404`  | No such resource.                                                                                                                        | [`ErrorEnvelope`](#schema-errorenvelope) |
| `409`  | A state conflict: handle taken, already has a profile, already decided, asset already recorded, or a mint the chain has not indexed yet. | [`ErrorEnvelope`](#schema-errorenvelope) |
| `413`  | The request body is over the endpoint's limit (64 KiB of JSON, or 2 MiB for uploads).                                                    | [`ErrorEnvelope`](#schema-errorenvelope) |
| `422`  | The body parsed but one or more fields were rejected; `fields` explains which.                                                           | [`ErrorEnvelope`](#schema-errorenvelope) |

### `DELETE /api/v1/api-keys/{id}`

**Revoke an API key**

`revokeApiKey` · auth: walletSession · tags: Developer

| Name | In   | Required | Description | Schema |
| ---- | ---- | -------- | ----------- | ------ |
| `id` | path | yes      |             | string |

| Status | Meaning                                                                                                 | Body                                     |
| ------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `204`  | Revoked (or already revoked).                                                                           |                                          |
| `401`  | No valid wallet session or API key on the request.                                                      | [`ErrorEnvelope`](#schema-errorenvelope) |
| `403`  | Authenticated, but not allowed to act on this resource (wrong wallet, or an API key without the scope). | [`ErrorEnvelope`](#schema-errorenvelope) |
| `404`  | No such resource.                                                                                       | [`ErrorEnvelope`](#schema-errorenvelope) |

### `GET /api/v1/webhooks`

**List this profile's webhooks**

`listWebhooks` · auth: walletSession · tags: Developer

| Status | Meaning                                            | Body                                     |
| ------ | -------------------------------------------------- | ---------------------------------------- |
| `200`  | Subscriptions, newest first. No signing secret.    | [`WebhookList`](#schema-webhooklist)     |
| `401`  | No valid wallet session or API key on the request. | [`ErrorEnvelope`](#schema-errorenvelope) |
| `404`  | No such resource.                                  | [`ErrorEnvelope`](#schema-errorenvelope) |

### `POST /api/v1/webhooks`

**Register a webhook**

`createWebhook` · auth: walletSession · tags: Developer

`https` is required in production; loopback and private hosts are
refused always. The signing secret is returned once, whether the caller
supplied it or the server generated it.

**Request body** (required)

- `application/json` → [`WebhookCreate`](#schema-webhookcreate)

| Status | Meaning                                                                               | Body                                       |
| ------ | ------------------------------------------------------------------------------------- | ------------------------------------------ |
| `201`  | The subscription and its one-time signing secret.                                     | [`WebhookCreated`](#schema-webhookcreated) |
| `400`  | Malformed JSON body, or a required field missing or too long.                         | [`ErrorEnvelope`](#schema-errorenvelope)   |
| `401`  | No valid wallet session or API key on the request.                                    | [`ErrorEnvelope`](#schema-errorenvelope)   |
| `404`  | No such resource.                                                                     | [`ErrorEnvelope`](#schema-errorenvelope)   |
| `413`  | The request body is over the endpoint's limit (64 KiB of JSON, or 2 MiB for uploads). | [`ErrorEnvelope`](#schema-errorenvelope)   |
| `422`  | The body parsed but one or more fields were rejected; `fields` explains which.        | [`ErrorEnvelope`](#schema-errorenvelope)   |

### `DELETE /api/v1/webhooks/{id}`

**Delete a webhook**

`deleteWebhook` · auth: walletSession · tags: Developer

Its queued and delivered rows are deleted with it.

| Name | In   | Required | Description | Schema |
| ---- | ---- | -------- | ----------- | ------ |
| `id` | path | yes      |             | string |

| Status | Meaning                                                                                                 | Body                                     |
| ------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `204`  | Deleted.                                                                                                |                                          |
| `401`  | No valid wallet session or API key on the request.                                                      | [`ErrorEnvelope`](#schema-errorenvelope) |
| `403`  | Authenticated, but not allowed to act on this resource (wrong wallet, or an API key without the scope). | [`ErrorEnvelope`](#schema-errorenvelope) |
| `404`  | No such resource.                                                                                       | [`ErrorEnvelope`](#schema-errorenvelope) |

## Schemas

### <a id="schema-fielderror"></a> `FieldError`

Type: object

Required: `field`, `reason`

| Property | Type   | Description |
| -------- | ------ | ----------- |
| `field`  | string |             |
| `reason` | string |             |

### <a id="schema-errorenvelope"></a> `ErrorEnvelope`

Type: object

Required: `error`

| Property                | Type                                        | Description |
| ----------------------- | ------------------------------------------- | ----------- |
| `error`                 | object                                      |             |
| `error.code`            | string                                      |             |
| `error.message`         | string                                      |             |
| `error.fields`          | array of [`FieldError`](#schema-fielderror) |             |
| `error.fields[].field`  | string                                      |             |
| `error.fields[].reason` | string                                      |             |

### <a id="schema-profilekind"></a> `ProfileKind`

Type: string · enum `USER`, `ORG`

### <a id="schema-comm"></a> `Comm`

Type: object

Required: `label`, `handle`

| Property | Type                   | Description |
| -------- | ---------------------- | ----------- |
| `label`  | string · maxLength 24  |             |
| `handle` | string · maxLength 120 |             |
| `icon`   | string · maxLength 32  |             |
| `tone`   | string · maxLength 24  |             |
| `pinned` | boolean                |             |

### <a id="schema-profilemint"></a> `ProfileMint`

Type: object

Required: `asset`, `signature`, `mintedAt`, `donationLamports`, `donationCents`

| Property           | Type    | Description |
| ------------------ | ------- | ----------- |
| `asset`            | string  |             |
| `signature`        | string  |             |
| `mintedAt`         | string  |             |
| `donationLamports` | integer |             |
| `donationCents`    | integer |             |

### <a id="schema-profile"></a> `Profile`

Type: object

Required: `id`, `handle`, `kind`, `displayName`, `title`, `bio`, `seed`, `joinedOn`, `comms`, `bannerConfig`, `bannerUrl`, `ogUrl`, `ownerId`, `mint`, `rev`, `createdAt`, `updatedAt`

| Property         | Type                                                | Description                                 |
| ---------------- | --------------------------------------------------- | ------------------------------------------- |
| `id`             | string                                              |                                             |
| `handle`         | string                                              |                                             |
| `kind`           | [`ProfileKind`](#schema-profilekind)                |                                             |
| `displayName`    | string                                              |                                             |
| `title`          | string \| null                                      |                                             |
| `bio`            | string \| null                                      |                                             |
| `seed`           | integer \| null                                     |                                             |
| `joinedOn`       | string (date)                                       |                                             |
| `comms`          | array of [`Comm`](#schema-comm)                     |                                             |
| `comms[].label`  | string · maxLength 24                               |                                             |
| `comms[].handle` | string · maxLength 120                              |                                             |
| `comms[].icon`   | string · maxLength 32                               |                                             |
| `comms[].tone`   | string · maxLength 24                               |                                             |
| `comms[].pinned` | boolean                                             |                                             |
| `bannerConfig`   | object \| null                                      |                                             |
| `bannerUrl`      | string \| null                                      |                                             |
| `ogUrl`          | string \| null                                      |                                             |
| `ownerId`        | string \| null                                      | The owning wallet, public in this response. |
| `mint`           | one of [`ProfileMint`](#schema-profilemint) \| null |                                             |
| `rev`            | integer                                             |                                             |
| `createdAt`      | string                                              |                                             |
| `updatedAt`      | string                                              |                                             |

### <a id="schema-profilecreate"></a> `ProfileCreate`

Type: object

Required: `handle`, `kind`, `displayName`, `joinedOn`

| Property         | Type                                     | Description                                          |
| ---------------- | ---------------------------------------- | ---------------------------------------------------- |
| `handle`         | string                                   | 4-32 chars, `a-z0-9-`, no edge hyphen, not reserved. |
| `kind`           | [`ProfileKind`](#schema-profilekind)     |                                                      |
| `displayName`    | string · maxLength 80                    |                                                      |
| `joinedOn`       | string (date)                            |                                                      |
| `title`          | string \| null · maxLength 48            |                                                      |
| `bio`            | string \| null · maxLength 280           |                                                      |
| `seed`           | integer \| null · min 0 · max 2147483647 |                                                      |
| `comms`          | array of [`Comm`](#schema-comm)          |                                                      |
| `comms[].label`  | string · maxLength 24                    |                                                      |
| `comms[].handle` | string · maxLength 120                   |                                                      |
| `comms[].icon`   | string · maxLength 32                    |                                                      |
| `comms[].tone`   | string · maxLength 24                    |                                                      |
| `comms[].pinned` | boolean                                  |                                                      |
| `bannerConfig`   | object \| null                           |                                                      |
| `bannerUrl`      | string \| null · maxLength 512           |                                                      |
| `ogUrl`          | string \| null · maxLength 512           |                                                      |

### <a id="schema-profilepatch"></a> `ProfilePatch`

Any subset of the writable fields; `handle` and `kind` are ignored.

Type: object

| Property         | Type                                     | Description |
| ---------------- | ---------------------------------------- | ----------- |
| `displayName`    | string · maxLength 80                    |             |
| `title`          | string \| null · maxLength 48            |             |
| `bio`            | string \| null · maxLength 280           |             |
| `seed`           | integer \| null · min 0 · max 2147483647 |             |
| `joinedOn`       | string (date)                            |             |
| `comms`          | array of [`Comm`](#schema-comm)          |             |
| `comms[].label`  | string · maxLength 24                    |             |
| `comms[].handle` | string · maxLength 120                   |             |
| `comms[].icon`   | string · maxLength 32                    |             |
| `comms[].tone`   | string · maxLength 24                    |             |
| `comms[].pinned` | boolean                                  |             |
| `bannerConfig`   | object \| null                           |             |
| `bannerUrl`      | string \| null · maxLength 512           |             |
| `ogUrl`          | string \| null · maxLength 512           |             |

### <a id="schema-questtype"></a> `QuestType`

Type: string · enum `PROJECT`, `CONTENT`

### <a id="schema-queststatus"></a> `QuestStatus`

Type: string · enum `IN_PROGRESS`, `SHIPPED`

### <a id="schema-quest"></a> `Quest`

Type: object

Required: `id`, `profileId`, `type`, `status`, `title`, `blurb`, `stack`, `link`, `datedOn`, `pinned`, `sort`, `createdAt`, `updatedAt`

| Property    | Type                                 | Description |
| ----------- | ------------------------------------ | ----------- |
| `id`        | string                               |             |
| `profileId` | string                               |             |
| `type`      | [`QuestType`](#schema-questtype)     |             |
| `status`    | [`QuestStatus`](#schema-queststatus) |             |
| `title`     | string                               |             |
| `blurb`     | string \| null                       |             |
| `stack`     | array of string                      |             |
| `link`      | string \| null                       |             |
| `datedOn`   | string \| null (date)                |             |
| `pinned`    | boolean                              |             |
| `sort`      | integer                              |             |
| `createdAt` | string                               |             |
| `updatedAt` | string                               |             |

### <a id="schema-questcreate"></a> `QuestCreate`

Type: object

Required: `type`, `status`, `title`

| Property  | Type                                 | Description                                         |
| --------- | ------------------------------------ | --------------------------------------------------- |
| `type`    | [`QuestType`](#schema-questtype)     |                                                     |
| `status`  | [`QuestStatus`](#schema-queststatus) |                                                     |
| `title`   | string · maxLength 80                |                                                     |
| `blurb`   | string \| null · maxLength 200       |                                                     |
| `stack`   | array of string · maxLength 24       |                                                     |
| `link`    | string \| null · maxLength 512       | No whitespace; only http(s) if a scheme is present. |
| `datedOn` | string \| null (date)                |                                                     |
| `pinned`  | boolean                              |                                                     |
| `sort`    | integer · min 0 · max 2147483647     |                                                     |

### <a id="schema-questpatch"></a> `QuestPatch`

Any subset of the quest fields.

Type: object

| Property  | Type                                 | Description |
| --------- | ------------------------------------ | ----------- |
| `type`    | [`QuestType`](#schema-questtype)     |             |
| `status`  | [`QuestStatus`](#schema-queststatus) |             |
| `title`   | string · maxLength 80                |             |
| `blurb`   | string \| null · maxLength 200       |             |
| `stack`   | array of string · maxLength 24       |             |
| `link`    | string \| null · maxLength 512       |             |
| `datedOn` | string \| null (date)                |             |
| `pinned`  | boolean                              |             |
| `sort`    | integer · min 0 · max 2147483647     |             |

### <a id="schema-searchhit"></a> `SearchHit`

Type: object

Required: `handle`, `displayName`, `title`, `kind`, `seed`

| Property      | Type                                 | Description |
| ------------- | ------------------------------------ | ----------- |
| `handle`      | string                               |             |
| `displayName` | string                               |             |
| `title`       | string \| null                       |             |
| `kind`        | [`ProfileKind`](#schema-profilekind) |             |
| `seed`        | integer \| null                      |             |

### <a id="schema-searchresponse"></a> `SearchResponse`

Type: object

Required: `results`, `total`, `page`, `pageSize`, `pageCount`

| Property                | Type                                      | Description |
| ----------------------- | ----------------------------------------- | ----------- |
| `results`               | array of [`SearchHit`](#schema-searchhit) |             |
| `results[].handle`      | string                                    |             |
| `results[].displayName` | string                                    |             |
| `results[].title`       | string \| null                            |             |
| `results[].kind`        | [`ProfileKind`](#schema-profilekind)      |             |
| `results[].seed`        | integer \| null                           |             |
| `total`                 | integer                                   |             |
| `page`                  | integer                                   |             |
| `pageSize`              | integer                                   |             |
| `pageCount`             | integer                                   |             |

### <a id="schema-handlerejection"></a> `HandleRejection`

Type: string · enum `TOO_SHORT`, `TOO_LONG`, `CHARSET`, `EDGE_HYPHEN`, `RESERVED`

### <a id="schema-handlecheck"></a> `HandleCheck`

Type: object

Required: `handle`, `valid`, `available`

| Property    | Type                                         | Description |
| ----------- | -------------------------------------------- | ----------- |
| `handle`    | string                                       |             |
| `valid`     | boolean                                      |             |
| `reason`    | [`HandleRejection`](#schema-handlerejection) |             |
| `available` | boolean                                      |             |

### <a id="schema-nonceresponse"></a> `NonceResponse`

Type: object

Required: `nonce`, `issuedAt`

| Property   | Type               | Description |
| ---------- | ------------------ | ----------- |
| `nonce`    | string             |             |
| `issuedAt` | string (date-time) |             |

### <a id="schema-verifyrequest"></a> `VerifyRequest`

Type: object

Required: `message`, `signature`

| Property    | Type                    | Description                              |
| ----------- | ----------------------- | ---------------------------------------- |
| `message`   | string · maxLength 1024 | The exact SIWS text that was signed.     |
| `signature` | string · maxLength 256  | Base64 of the 64-byte Ed25519 signature. |

### <a id="schema-verifyresponse"></a> `VerifyResponse`

Type: object

Required: `address`, `profile`

| Property  | Type                                        | Description |
| --------- | ------------------------------------------- | ----------- |
| `address` | string                                      |             |
| `profile` | one of [`Profile`](#schema-profile) \| null |             |

### <a id="schema-sessionresponse"></a> `SessionResponse`

Type: object

Required: `address`, `profile`

| Property  | Type                                        | Description |
| --------- | ------------------------------------------- | ----------- |
| `address` | string                                      |             |
| `profile` | one of [`Profile`](#schema-profile) \| null |             |

### <a id="schema-publicmintconfig"></a> `PublicMintConfig`

Type: object

Required: `cluster`, `rpcUrl`, `treasury`, `collection`

| Property     | Type                                   | Description                                                                       |
| ------------ | -------------------------------------- | --------------------------------------------------------------------------------- |
| `cluster`    | string · enum `devnet`, `mainnet-beta` |                                                                                   |
| `rpcUrl`     | string (uri)                           | The public RPC browsers send through; the server's DAS endpoint is never exposed. |
| `treasury`   | string                                 |                                                                                   |
| `collection` | string \| null                         |                                                                                   |

### <a id="schema-donationtier"></a> `DonationTier`

Type: object

Required: `cents`, `label`, `blurb`, `lamports`

| Property   | Type    | Description |
| ---------- | ------- | ----------- |
| `cents`    | integer |             |
| `label`    | string  |             |
| `blurb`    | string  |             |
| `lamports` | integer |             |

### <a id="schema-mintquote"></a> `MintQuote`

Type: object

Required: `config`, `solUsd`, `expiresAt`, `tiers`, `lamportsPerCent`, `maxCents`

| Property           | Type                                            | Description                                     |
| ------------------ | ----------------------------------------------- | ----------------------------------------------- |
| `config`           | [`PublicMintConfig`](#schema-publicmintconfig)  |                                                 |
| `solUsd`           | number                                          |                                                 |
| `expiresAt`        | integer                                         | Unix seconds; the quote is good for 30 seconds. |
| `tiers`            | array of [`DonationTier`](#schema-donationtier) |                                                 |
| `tiers[].cents`    | integer                                         |                                                 |
| `tiers[].label`    | string                                          |                                                 |
| `tiers[].blurb`    | string                                          |                                                 |
| `tiers[].lamports` | integer                                         |                                                 |
| `lamportsPerCent`  | number                                          |                                                 |
| `maxCents`         | integer                                         |                                                 |

### <a id="schema-mintrequest"></a> `MintRequest`

`{}` means "look at the chain yourself". A non-empty body must carry all
four fields and is checked as one claim.

Type: object

| Property           | Type                          | Description |
| ------------------ | ----------------------------- | ----------- |
| `asset`            | string                        |             |
| `signature`        | string                        |             |
| `donationCents`    | integer · min 0 · max 1000000 |             |
| `donationLamports` | integer · min 0               |             |

### <a id="schema-orgrequestcreate"></a> `OrgRequestCreate`

Type: all of [`ProfileCreate`](#schema-profilecreate) + object

### <a id="schema-orgrequest"></a> `OrgRequest`

Type: object

Required: `id`, `handle`, `contact`, `note`, `profile`, `ownerId`, `status`, `decidedAt`, `decisionNote`, `profileId`, `claimedBy`, `createdAt`, `updatedAt`

| Property       | Type                                            | Description |
| -------------- | ----------------------------------------------- | ----------- |
| `id`           | string                                          |             |
| `handle`       | string                                          |             |
| `contact`      | string                                          |             |
| `note`         | string \| null                                  |             |
| `profile`      | [`ProfileCreate`](#schema-profilecreate)        |             |
| `ownerId`      | string \| null                                  |             |
| `status`       | string · enum `PENDING`, `APPROVED`, `REJECTED` |             |
| `decidedAt`    | string \| null                                  |             |
| `decisionNote` | string \| null                                  |             |
| `profileId`    | string \| null                                  |             |
| `claimedBy`    | one of object \| null                           |             |
| `createdAt`    | string                                          |             |
| `updatedAt`    | string                                          |             |

### <a id="schema-emailupdate"></a> `EmailUpdate`

Type: object

Required: `email`

| Property | Type           | Description                                 |
| -------- | -------------- | ------------------------------------------- |
| `email`  | string \| null | Null or an empty string clears the address. |

### <a id="schema-emailresponse"></a> `EmailResponse`

Type: object

Required: `email`

| Property | Type           | Description |
| -------- | -------------- | ----------- |
| `email`  | string \| null |             |

### <a id="schema-githubimport"></a> `GitHubImport`

Type: object

Required: `username`, `displayName`, `bio`, `comms`

| Property         | Type                            | Description |
| ---------------- | ------------------------------- | ----------- |
| `username`       | string                          |             |
| `displayName`    | string                          |             |
| `bio`            | string \| null                  |             |
| `comms`          | array of [`Comm`](#schema-comm) |             |
| `comms[].label`  | string · maxLength 24           |             |
| `comms[].handle` | string · maxLength 120          |             |
| `comms[].icon`   | string · maxLength 32           |             |
| `comms[].tone`   | string · maxLength 24           |             |
| `comms[].pinned` | boolean                         |             |

### <a id="schema-analyticseventrequest"></a> `AnalyticsEventRequest`

Type: object

Required: `handle`, `kind`

| Property | Type                               | Description                                                           |
| -------- | ---------------------------------- | --------------------------------------------------------------------- |
| `handle` | string · maxLength 64              |                                                                       |
| `kind`   | string · enum `VIEW`, `LINK_CLICK` |                                                                       |
| `source` | string \| null · maxLength 2048    | Referrer for a view, outbound URL for a click; only the host is kept. |

### <a id="schema-analyticssummary"></a> `AnalyticsSummary`

Type: object

Required: `totals`, `viewsByDay`, `referrers`, `links`

| Property             | Type            | Description |
| -------------------- | --------------- | ----------- |
| `totals`             | object          |             |
| `totals.views`       | integer         |             |
| `totals.visitors`    | integer         |             |
| `totals.clicks`      | integer         |             |
| `viewsByDay`         | array of object |             |
| `viewsByDay[].day`   | string          |             |
| `viewsByDay[].views` | integer         |             |
| `referrers`          | array of object |             |
| `referrers[].host`   | string          |             |
| `referrers[].views`  | integer         |             |
| `links`              | array of object |             |
| `links[].host`       | string          |             |
| `links[].clicks`     | integer         |             |

### <a id="schema-oembedpayload"></a> `OembedPayload`

Type: object

Required: `version`, `type`, `provider_name`, `provider_url`, `title`, `author_name`, `author_url`, `html`, `width`, `height`

| Property        | Type                | Description |
| --------------- | ------------------- | ----------- |
| `version`       | string · = `1.0`    |             |
| `type`          | string · = `rich`   |             |
| `provider_name` | string · = `Giftro` |             |
| `provider_url`  | string (uri)        |             |
| `title`         | string              |             |
| `author_name`   | string              |             |
| `author_url`    | string (uri)        |             |
| `html`          | string              |             |
| `width`         | integer             |             |
| `height`        | integer             |             |

### <a id="schema-metadataattribute"></a> `MetadataAttribute`

Type: object

Required: `trait_type`, `value`

| Property     | Type             | Description |
| ------------ | ---------------- | ----------- |
| `trait_type` | string           |             |
| `value`      | string \| number |             |

### <a id="schema-metadatadocument"></a> `MetadataDocument`

Type: object

Required: `name`, `symbol`, `description`, `external_url`, `attributes`

| Property                  | Type                                                      | Description |
| ------------------------- | --------------------------------------------------------- | ----------- |
| `name`                    | string                                                    |             |
| `symbol`                  | string                                                    |             |
| `description`             | string                                                    |             |
| `external_url`            | string (uri)                                              |             |
| `attributes`              | array of [`MetadataAttribute`](#schema-metadataattribute) |             |
| `attributes[].trait_type` | string                                                    |             |
| `attributes[].value`      | string \| number                                          |             |
| `image`                   | string                                                    |             |
| `properties`              | object                                                    |             |

### <a id="schema-apiscope"></a> `ApiScope`

Type: string · enum `profiles:read`, `badges:read`, `orgs:read`, `search:read`

### <a id="schema-apikey"></a> `ApiKey`

Type: object

Required: `id`, `profileId`, `name`, `prefix`, `scopes`, `lastUsedAt`, `createdAt`, `revokedAt`

| Property     | Type                                    | Description                                  |
| ------------ | --------------------------------------- | -------------------------------------------- |
| `id`         | string                                  |                                              |
| `profileId`  | string                                  |                                              |
| `name`       | string                                  |                                              |
| `prefix`     | string                                  | The public half of the key, safe to display. |
| `scopes`     | array of [`ApiScope`](#schema-apiscope) |                                              |
| `lastUsedAt` | string \| null                          |                                              |
| `createdAt`  | string                                  |                                              |
| `revokedAt`  | string \| null                          |                                              |

### <a id="schema-apikeycreate"></a> `ApiKeyCreate`

Type: object

Required: `name`

| Property | Type                                    | Description                |
| -------- | --------------------------------------- | -------------------------- |
| `name`   | string · minLength 1 · maxLength 60     | Unique per profile.        |
| `scopes` | array of [`ApiScope`](#schema-apiscope) | Omitted means every scope. |

### <a id="schema-apikeylist"></a> `ApiKeyList`

Type: object

Required: `keys`

| Property            | Type                                    | Description                                  |
| ------------------- | --------------------------------------- | -------------------------------------------- |
| `keys`              | array of [`ApiKey`](#schema-apikey)     |                                              |
| `keys[].id`         | string                                  |                                              |
| `keys[].profileId`  | string                                  |                                              |
| `keys[].name`       | string                                  |                                              |
| `keys[].prefix`     | string                                  | The public half of the key, safe to display. |
| `keys[].scopes`     | array of [`ApiScope`](#schema-apiscope) |                                              |
| `keys[].lastUsedAt` | string \| null                          |                                              |
| `keys[].createdAt`  | string                                  |                                              |
| `keys[].revokedAt`  | string \| null                          |                                              |

### <a id="schema-apikeycreated"></a> `ApiKeyCreated`

Type: object

Required: `key`, `apiKey`

| Property | Type                       | Description                                     |
| -------- | -------------------------- | ----------------------------------------------- |
| `key`    | string                     | The only copy that will ever exist. Shown once. |
| `apiKey` | [`ApiKey`](#schema-apikey) |                                                 |

### <a id="schema-webhookevent"></a> `WebhookEvent`

Type: string · enum `badge.issued`, `profile.updated`

### <a id="schema-webhook"></a> `Webhook`

Type: object

Required: `id`, `profileId`, `url`, `events`, `active`, `createdAt`

| Property    | Type                                            | Description |
| ----------- | ----------------------------------------------- | ----------- |
| `id`        | string                                          |             |
| `profileId` | string                                          |             |
| `url`       | string (uri)                                    |             |
| `events`    | array of [`WebhookEvent`](#schema-webhookevent) |             |
| `active`    | boolean                                         |             |
| `createdAt` | string                                          |             |

### <a id="schema-webhookcreate"></a> `WebhookCreate`

Type: object

Required: `url`

| Property | Type                                            | Description                                                 |
| -------- | ----------------------------------------------- | ----------------------------------------------------------- |
| `url`    | string (uri) · maxLength 2048                   | http(s); https in production. No loopback or private hosts. |
| `events` | array of [`WebhookEvent`](#schema-webhookevent) | Omitted means every event.                                  |
| `secret` | string · minLength 16 · maxLength 128           | Omitted means the server generates one.                     |

### <a id="schema-webhooklist"></a> `WebhookList`

Type: object

Required: `webhooks`

| Property               | Type                                            | Description |
| ---------------------- | ----------------------------------------------- | ----------- |
| `webhooks`             | array of [`Webhook`](#schema-webhook)           |             |
| `webhooks[].id`        | string                                          |             |
| `webhooks[].profileId` | string                                          |             |
| `webhooks[].url`       | string (uri)                                    |             |
| `webhooks[].events`    | array of [`WebhookEvent`](#schema-webhookevent) |             |
| `webhooks[].active`    | boolean                                         |             |
| `webhooks[].createdAt` | string                                          |             |

### <a id="schema-webhookcreated"></a> `WebhookCreated`

Type: object

Required: `webhook`, `secret`

| Property  | Type                         | Description                       |
| --------- | ---------------------------- | --------------------------------- |
| `webhook` | [`Webhook`](#schema-webhook) |                                   |
| `secret`  | string                       | The HMAC signing key. Shown once. |

### <a id="schema-badgekind"></a> `BadgeKind`

Type: string · enum `AWARD`, `MEMBERSHIP`, `ATTENDANCE`

### <a id="schema-badgeonsheet"></a> `BadgeOnSheet`

Type: object

Required: `id`, `kind`, `name`, `issuerHandle`, `issuerVerified`, `issuedAt`

| Property         | Type                             | Description |
| ---------------- | -------------------------------- | ----------- |
| `id`             | string                           |             |
| `kind`           | [`BadgeKind`](#schema-badgekind) |             |
| `name`           | string                           |             |
| `issuerHandle`   | string                           |             |
| `issuerVerified` | boolean                          |             |
| `issuedAt`       | string                           |             |

### <a id="schema-publicbadge"></a> `PublicBadge`

Type: object

Required: `id`, `kind`, `name`, `description`, `issuerHandle`, `issuerDisplayName`, `issuerVerified`, `recipientHandle`, `recipientDisplayName`, `recipientWallet`, `status`, `note`, `mintAddress`, `issuedAt`, `claimedAt`, `revokedAt`

| Property               | Type                                          | Description |
| ---------------------- | --------------------------------------------- | ----------- |
| `id`                   | string                                        |             |
| `kind`                 | [`BadgeKind`](#schema-badgekind)              |             |
| `name`                 | string                                        |             |
| `description`          | string \| null                                |             |
| `issuerHandle`         | string                                        |             |
| `issuerDisplayName`    | string                                        |             |
| `issuerVerified`       | boolean                                       |             |
| `recipientHandle`      | string \| null                                |             |
| `recipientDisplayName` | string \| null                                |             |
| `recipientWallet`      | string \| null                                |             |
| `status`               | string · enum `PENDING`, `CLAIMED`, `REVOKED` |             |
| `note`                 | string \| null                                |             |
| `mintAddress`          | string \| null                                |             |
| `issuedAt`             | string                                        |             |
| `claimedAt`            | string \| null                                |             |
| `revokedAt`            | string \| null                                |             |

### <a id="schema-partnerrequestcreate"></a> `PartnerRequestCreate`

Type: object

Required: `name`, `contact`, `about`

| Property  | Type                           | Description                                          |
| --------- | ------------------------------ | ---------------------------------------------------- |
| `name`    | string · maxLength 80          | The community or organisation.                       |
| `contact` | string · maxLength 200         | An email, a handle, or both -- whatever reaches you. |
| `link`    | string \| null · maxLength 300 | An optional absolute http(s) URL.                    |
| `about`   | string · maxLength 1000        | Who the community is and what it would issue.        |

### <a id="schema-badgeissuerequest"></a> `BadgeIssueRequest`

Type: object

Required: `templateId`, `recipient`

| Property     | Type                           | Description                                                                                                           |
| ------------ | ------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `templateId` | string                         | A template belonging to the org in the path.                                                                          |
| `recipient`  | string · maxLength 64          | A handle, `@handle`, a base58 wallet, or `wallet:` / `handle:` to force which one a value that could be either means. |
| `note`       | string \| null · maxLength 280 | Private to the issuer; never on the public sheet.                                                                     |

### <a id="schema-issuedbadge"></a> `IssuedBadge`

The console's Badge record. `claimCode` is present only while a
`PENDING` issuance waits for its wallet to claim it.

Type: object

Required: `id`, `templateId`, `issuerProfileId`, `recipientProfileId`, `recipientWallet`, `status`, `claimCode`, `note`, `issuedAt`, `claimedAt`, `revokedAt`

| Property             | Type                                          | Description                                                      |
| -------------------- | --------------------------------------------- | ---------------------------------------------------------------- |
| `id`                 | string                                        |                                                                  |
| `templateId`         | string                                        |                                                                  |
| `issuerProfileId`    | string                                        |                                                                  |
| `recipientProfileId` | string \| null                                |                                                                  |
| `recipientWallet`    | string \| null                                |                                                                  |
| `status`             | string · enum `PENDING`, `CLAIMED`, `REVOKED` |                                                                  |
| `claimCode`          | string \| null                                | The one-time claim code for a pending badge. Treat as sensitive. |
| `note`               | string \| null                                |                                                                  |
| `issuedAt`           | string                                        |                                                                  |
| `claimedAt`          | string \| null                                |                                                                  |
| `revokedAt`          | string \| null                                |                                                                  |

### <a id="schema-orgbadge"></a> `OrgBadge`

Type: object

Required: `id`, `kind`, `templateName`, `recipientHandle`, `recipientDisplayName`, `status`, `issuedAt`

| Property               | Type                                          | Description |
| ---------------------- | --------------------------------------------- | ----------- |
| `id`                   | string                                        |             |
| `kind`                 | [`BadgeKind`](#schema-badgekind)              |             |
| `templateName`         | string                                        |             |
| `recipientHandle`      | string \| null                                |             |
| `recipientDisplayName` | string \| null                                |             |
| `status`               | string · enum `PENDING`, `CLAIMED`, `REVOKED` |             |
| `issuedAt`             | string                                        |             |

### <a id="schema-orgdetail"></a> `OrgDetail`

Type: object

Required: `profile`, `verified`, `badges`

| Property                        | Type                                          | Description |
| ------------------------------- | --------------------------------------------- | ----------- |
| `profile`                       | [`Profile`](#schema-profile)                  |             |
| `verified`                      | boolean                                       |             |
| `badges`                        | array of [`OrgBadge`](#schema-orgbadge)       |             |
| `badges[].id`                   | string                                        |             |
| `badges[].kind`                 | [`BadgeKind`](#schema-badgekind)              |             |
| `badges[].templateName`         | string                                        |             |
| `badges[].recipientHandle`      | string \| null                                |             |
| `badges[].recipientDisplayName` | string \| null                                |             |
| `badges[].status`               | string · enum `PENDING`, `CLAIMED`, `REVOKED` |             |
| `badges[].issuedAt`             | string                                        |             |

### <a id="schema-profilelist"></a> `ProfileList`

Type: object

Required: `profiles`, `total`

| Property                  | Type                                                | Description                                 |
| ------------------------- | --------------------------------------------------- | ------------------------------------------- |
| `profiles`                | array of [`Profile`](#schema-profile)               |                                             |
| `profiles[].id`           | string                                              |                                             |
| `profiles[].handle`       | string                                              |                                             |
| `profiles[].kind`         | [`ProfileKind`](#schema-profilekind)                |                                             |
| `profiles[].displayName`  | string                                              |                                             |
| `profiles[].title`        | string \| null                                      |                                             |
| `profiles[].bio`          | string \| null                                      |                                             |
| `profiles[].seed`         | integer \| null                                     |                                             |
| `profiles[].joinedOn`     | string (date)                                       |                                             |
| `profiles[].comms`        | array of [`Comm`](#schema-comm)                     |                                             |
| `profiles[].bannerConfig` | object \| null                                      |                                             |
| `profiles[].bannerUrl`    | string \| null                                      |                                             |
| `profiles[].ogUrl`        | string \| null                                      |                                             |
| `profiles[].ownerId`      | string \| null                                      | The owning wallet, public in this response. |
| `profiles[].mint`         | one of [`ProfileMint`](#schema-profilemint) \| null |                                             |
| `profiles[].rev`          | integer                                             |                                             |
| `profiles[].createdAt`    | string                                              |                                             |
| `profiles[].updatedAt`    | string                                              |                                             |
| `total`                   | integer                                             |                                             |
