# Sandbox environment

**Status: no hosted sandbox exists.** This document is the honest account of
what an API consumer can use today, what is missing, and the exact steps to
build it. The code seam is in place:

- `src/lib/flags.ts` registers `sandbox` and `webhooks` flags (default off);
  a sandbox deployment can flip them without a code change once something
  reads them.
- `@giftro/sdk` takes `baseUrl`, so pointing at a sandbox (or local) host is a
  one-line change: `new GiftroClient({ apiKey, baseUrl: 'http://localhost:4321' })`.
- The `feature_flag` table (migration `0024_feature_flags.sql`) is ready for
  the rows.

## What exists today: the local sandbox

A throwaway Worker and D1 on your machine, seeded with demo profiles and a
fixed read-only API key. It is a real sandbox in the sense that matters --
dev data, no production writes, nothing to provision -- but it runs locally
rather than on a Giftro host.

```bash
# 1. Dependencies
bun install

# 2. Local D1 + demo profiles (demo-dev, demo-org)
bun run seed

# 3. A fixed sandbox key, attached to the seeded demo-dev profile.
#    prefix 000000000000, secret 64 zeros. This is a local-only credential;
#    the hash below is SHA-256('giftro-api-key:v1:<the key>').
bun run db:shell "INSERT INTO api_key (id, profile_id, name, prefix, secret_hash, scopes, created_at)
  VALUES ('sandbox-key', 'seed-demo-dev', 'sandbox', '000000000000',
          '609791ce9566a30a44688c2343d4775638a206611b426104d23e373ae1b6b0a3',
          'profiles:read badges:read orgs:read search:read', '2026-01-01T00:00:00.000Z')
  ON CONFLICT (prefix) DO NOTHING;"

# 4. The Worker
bun run dev
```

```bash
export GIFTRO_API_KEY="gft_000000000000_$(printf '0%.0s' {1..64})"
curl -H "Authorization: Bearer $GIFTRO_API_KEY" \
     http://localhost:4321/api/v1/profiles/demo-dev
curl -H "Authorization: Bearer $GIFTRO_API_KEY" \
     http://localhost:4321/api/v1/search?q=demo
```

```ts
import { GiftroClient } from '@giftro/sdk'

const sandbox = new GiftroClient({
  apiKey: process.env.GIFTRO_API_KEY!,
  baseUrl: 'http://localhost:4321',
})
```

Notes on the local sandbox:

- **It is your local database.** `bun run seed` is upsert-only and the key is
  read-only, but anything else you run against `.wrangler/state` changes it.
  There is no reset command beyond deleting `.wrangler/state` and re-seeding.
- **Webhooks are not a concern by construction.** A bearer key is read-only:
  webhook subscriptions are managed with a wallet session, and a key cannot
  create one. Delivery only drains after an event, so a sandbox key emits
  nothing. Do not point a local webhook at a real endpoint if you create one
  by hand.
- **No minting, no money.** Mint vars are unset locally by default, and the
  read-only v1 surface has no mint endpoint anyway.
- **The admin gate is bypassed in dev** (`import.meta.env.DEV`), which is why
  `/admin` is reachable locally; `/api/v1` still authenticates the key.

## What a hosted sandbox needs (not built)

A `sandbox.giftro.fun` that behaves like the real API without touching real
data. That is infrastructure -- a second Worker environment, a second D1, a
second KV namespace, an R2 bucket and a DNS record -- and it was not
provisioned in this change. The exact steps:

1. **Create the resources** (one Cloudflare account, separate from production):

   ```bash
   bunx wrangler d1 create giftro-sandbox
   bunx wrangler kv namespace create giftro-sandbox-session
   bunx wrangler r2 bucket create giftro-sandbox-assets
   ```

2. **Add an `env.sandbox` block** to `wrangler.jsonc` (not done here):

   ```jsonc
   "env": {
     "sandbox": {
       "name": "giftro-sandbox",
       "vars": {
         "FEATURE_FLAGS": "sandbox",
         "SOLANA_CLUSTER": "devnet",
         "GIFTRO_COLLECTION": "",
         "//": "No ACCESS_* vars: the admin gate fails closed on the sandbox."
       },
       "d1_databases": [
         { "binding": "DB", "database_name": "giftro-sandbox",
           "database_id": "<from step 1>", "migrations_dir": "./migrations" }
       ],
       "kv_namespaces": [
         { "binding": "SESSION", "id": "<from step 1>" }
       ],
       "r2_buckets": [
         { "binding": "MEDIA", "bucket_name": "giftro-sandbox-assets" }
       ],
       "routes": [
         { "pattern": "sandbox.giftro.fun", "custom_domain": true,
           "zone_id": "<the giftro.fun zone>" }
       ]
     }
   }
   ```

   Do **not** copy the production `DB`, `SESSION` or `MEDIA` bindings into it.
   A sandbox with production bindings is production with a misleading name.

3. **Migrate and seed** the sandbox database:

   ```bash
   bunx wrangler d1 migrations apply giftro-sandbox --remote --env sandbox
   # then a fixture SQL file (demo-dev, demo-org, a few badges) with:
   bunx wrangler d1 execute giftro-sandbox --remote --env sandbox --file=sandbox-fixtures.sql
   ```

4. **Deploy** (the build is not optional -- the adapter compiles
   `wrangler.jsonc` into `dist/server/wrangler.json`):

   ```bash
   bun run build && bunx wrangler deploy --env sandbox
   ```

5. **Create sandbox keys** exactly as in local: a wallet session on
   `https://sandbox.giftro.fun/settings`, or the same `INSERT INTO api_key`
   with a known dev secret. Keys live in the sandbox D1, so a sandbox key is
   useless against production and vice versa.

6. **Make the server honour the sandbox flag.** Registered but unread today:
   in the v1 gate, when `getFlag(db, 'sandbox', env)` is on --
   - keep every key read-only and cap scopes at the four read scopes;
   - skip `enqueueWebhookEvent`/the outbox drain (or read the `webhooks` flag
     there), so a sandbox can never call a consumer's real endpoint;
   - optionally serve fixture rows instead of the sandbox D1;
   - relax the rate-limit tier (the `ANONYMOUS`/`STANDARD`/`PARTNER` counters
     are shared code today).

7. **Mark it non-production** in the response and the site: a
   `x-giftro-sandbox: 1` header, a `noindex` robots rule for the whole host,
   and a banner on the sheet surfaces. A sandbox that looks identical to
   production is how people file bugs about fake data.

### Why an environment rather than a key scope

The roadmap suggests "a sandbox API key scope". A scope on the *same*
deployment is weaker: the code path still has production bindings one branch
away, and a mistake in the scope check reads real rows. A second environment
makes the separation a deployment fact. If an in-production sandbox is wanted
later, it needs a `sandbox` scope in `src/lib/auth/apiKey.ts` plus fixture
handlers -- neither exists today.

## What is honest to say

| Thing | State |
| --- | --- |
| Local sandbox recipe | **Works today** (this document) |
| SDK pointed at a sandbox host | **Works** (`baseUrl`) |
| `sandbox` / `webhooks` flags registered | **Done** |
| Hosted sandbox environment | **Not built** -- infrastructure steps above |
| Server-side flag gate / fixture data | **Not built** -- step 6 |
| Sandbox key scope | **Not built** -- deliberately deferred |
