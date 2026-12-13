# Feature flags

Staged rollouts, one row at a time. Implemented by `src/lib/flags.ts` over the
`feature_flag` table (migration `0024_feature_flags.sql`).

## The policy: default off

A flag only exists when the running code knows its name. `FEATURE_FLAGS` in
`src/lib/flags.ts` is that registry, and it is a code change first, a database
row second.

| Situation | Result |
| --- | --- |
| No row for a registered flag | **off** |
| Row with `enabled = 0` | **off** |
| Row with any value other than `1` | **off** |
| Row for a name this build does not register | ignored |
| The table cannot be read (D1 error) | every flag **off**, not cached, retried next request |
| `FEATURE_FLAGS` env override | wins over the table, in both directions |

This is deliberately the opposite of the rate limiters, which fail open. A
limiter that fails open lets traffic through; a flag that fails open would
ship an unfinished feature to everybody during a database incident.

A flag is **not** an authorization check. Never gate "may this wallet write"
on a flag: permissions come from ownership (`src/lib/auth/`), and a flag is a
rollout switch that an operator can flip.

## Reading a flag

```ts
import { getFlag } from '../lib/flags'

if (await getFlag(env.DB, 'sandbox', env)) {
  // serve sandbox behaviour
}
```

- `getFlag(db, name, env?, options?)` returns a boolean.
- `getFlagValue(...)` also returns where the answer came from
  (`'default' | 'env' | 'db'`), which is what a diagnostics screen wants.
- `getFlags(db, env?)` returns every registered flag at once.

`env` is the Worker env (or any `{ FEATURE_FLAGS?: string }`). Passing `env`
is what enables the override; omitting it makes the table the only source.

## Caching

The whole table is read with one query and cached per Worker isolate for
`FLAG_CACHE_TTL_MS` (30 seconds). Flags change at deploy/ops speed, so the TTL
is the staleness bound: a flipped flag takes effect within half a minute on
every isolate, without a deploy. `resetFlagCache()` drops it immediately
(tests, or an admin write that wants the next read to see itself).

Because the cache is per isolate, two requests in different Cloudflare
locations can disagree for one TTL. That is fine for a rollout gate and is
stated here rather than hidden.

## The environment override

`FEATURE_FLAGS` is a comma- or whitespace-separated list:

```bash
FEATURE_FLAGS="sandbox"                  # sandbox on
FEATURE_FLAGS="sandbox webhooks=false"   # sandbox on, webhooks off
FEATURE_FLAGS="-sandbox"                 # sandbox off even if the row says on
```

Accepted values are `true|on|1|yes` and `false|off|0|no`; a bare name means
on. Names are lowercased, later tokens win, and an unreadable token is ignored
rather than guessed at -- a typo must not turn anything on.

The override is for local development, a one-off incident kill switch, or a
preview deployment. A durable rollout belongs in the table. It is not currently
declared in `wrangler.jsonc`; add it there (or to `.dev.vars`) when a flag
needs it.

## The registry

| Flag | What it gates | State |
| --- | --- | --- |
| `api-v1` | The public `/api/v1` read surface | Registered; the surface is live, the flag is the kill switch |
| `sandbox` | Sandbox API behaviour (see [sandbox.md](./sandbox.md)) | Registered; no server-side sandbox yet |
| `webhooks` | Webhook enqueueing and delivery | Registered; delivery is live |

A registered flag that nothing reads yet is intentional: it lets the operator
prepare a row before the code that reads it ships. Adding a flag is:

1. Add its name to `FEATURE_FLAGS` in `src/lib/flags.ts` (and a doc row here).
2. Read it with `getFlag(...)` at the decision point.
3. Insert a row in each environment when the rollout starts:
   ```sql
   INSERT INTO feature_flag (name, enabled, description, updated_at)
   VALUES ('sandbox', 1, 'Serve sandbox API behaviour', '2026-12-13T00:00:00.000Z')
   ON CONFLICT (name) DO UPDATE
     SET enabled = excluded.enabled, updated_at = excluded.updated_at;
   ```
4. Remove the flag and its reads when the feature is fully on; a flag that
   outlives its rollout is a permanent branch nobody tests.

## Admin UI

There is none this wave. The table is edited with SQL (`bun run db:shell` for
local, `wrangler d1 execute` for remote). A dashboard toggle belongs in
`/admin` later, with an audit log -- the table already keeps `description` and
`updated_at` for it.

## Tests

- `test/unit/feature-flags.test.ts` -- override grammar, default-off, cache
  window, fail-closed.
- `test/integration/feature-flags.test.ts` -- the real table, the CHECK, the
  cache against D1, and the env override.
