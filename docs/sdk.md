# TypeScript SDK

`@giftro/sdk` is a small typed client for the public [`/api/v1`](./api.md#public-api-v1)
read surface: profiles, badges, orgs and search, authenticated with an API key.

It is a **workspace package** at `packages/sdk/`, not a module under `src/lib/`.
That is the deliberate part:

- **It cannot import the app.** Its own `tsconfig.json` and `package.json` have
  no path into `src/`, so the SDK cannot pick up D1, Worker or wallet types by
  accident. The wire types are declared in `packages/sdk/src/types.ts` on
  purpose -- an SDK that imports the server's source is not an SDK.
- **The root app build does not see it.** Nothing in `src/` imports
  `@giftro/sdk`; Astro never bundles it, and the bundle budget is unaffected.
  Bun links it into `node_modules` only because the root declares
  `workspaces: ["packages/*"]`.
- **It has its own build and tests.** `bun run --cwd packages/sdk build`
  emits `dist/` with declarations; the root Vitest config also has an `sdk`
  project so `bun run test` covers it.

## Install and use

Inside this repo (already linked by `bun install`):

```ts
import { GiftroClient } from '@giftro/sdk'

const giftro = new GiftroClient({ apiKey: process.env.GIFTRO_API_KEY! })
const { profiles, total } = await giftro.listProfiles({ kind: 'ORG', pageSize: 10 })
```

Outside the repo, build the package and install it from the workspace (or a
packed tarball) until it is published:

```bash
bun run --cwd packages/sdk build
bun add ./packages/sdk          # from this repo
```

An API key is created by the profile's wallet at `/settings` or
`POST /api/v1/api-keys`; the secret is shown once.

## Surface

```ts
class GiftroClient {
  constructor(options: {
    apiKey: string
    baseUrl?: string   // defaults to https://giftro.fun
    fetch?: FetchLike  // tests, or a non-global fetch
    timeoutMs?: number // optional AbortSignal timeout
  })

  listProfiles(params?: ProfileListParams): Promise<ProfileList>
  getProfile(handle: string): Promise<Profile>
  listProfileBadges(handle: string): Promise<{ badges: BadgeOnSheet[] }>

  getBadge(id: string): Promise<PublicBadge>

  listOrgs(params?: OrgListParams): Promise<ProfileList>
  getOrg(handle: string): Promise<OrgDetail>

  search(params?: SearchParams): Promise<SearchResponse>
}
```

The types mirror `docs/openapi.yaml`. Two pagination conventions coexist
because the API has both: profile/org lists are **0-based** (`page=0`), search
is **1-based** (`page=1`). Handles are normalised server-side, so
`getProfile('NIRAJ')` is fine; the client only percent-encodes the path
segment.

Every response has the same envelope the unversioned API uses -- a `Profile`,
`{ profiles, total }`, `{ badges }`, `{ results, total, page, pageSize,
pageCount }` -- so nothing is reshaped in the client.

## Errors

```ts
import { GiftroApiError, GiftroNetworkError } from '@giftro/sdk'

try {
  await giftro.getProfile('niraj')
} catch (error) {
  if (error instanceof GiftroApiError) {
    // error.status      401 | 403 | 404 | 422 | 429 | 500 ...
    // error.code        'UNAUTHORIZED' | 'FORBIDDEN' | ... (stable)
    // error.message     the envelope's human message
    // error.fields      [{ field, reason }] on a validation failure
    // error.retryAfterSeconds  on a 429
  } else if (error instanceof GiftroNetworkError) {
    // never reached the API, or its body was not JSON
  }
}
```

`code` is the thing to branch on; several codes share a status and the status
can change. A non-envelope response (a proxy error page) becomes
`GiftroApiError` with `code: 'HTTP_<status>'`.

## Sandbox

There is no hosted sandbox yet -- see [sandbox.md](./sandbox.md) for what exists
today and what a real one needs. The SDK is ready for it: point `baseUrl` at
the sandbox deployment (or at `http://localhost:4321` for local dev) and every
method works unchanged.

## Versioning

The SDK follows `/api/v1`: additive fields and endpoints are minor releases,
a breaking change waits for `/api/v2`. It is `0.x` until the surface has an
external consumer.

## Develop

```bash
bun install
bunx vitest run --project sdk          # from the repo root
bun run --cwd packages/sdk test        # standalone
bun run --cwd packages/sdk typecheck
bun run --cwd packages/sdk build
```
