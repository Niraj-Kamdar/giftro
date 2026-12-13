# E2E

Playwright drives the real app: an Astro dev server on `http://localhost:4322`,
reading a throwaway D1 database seeded from `scripts/seed.sql`.

## One-time setup

Chromium has to be downloaded once per machine (it is not a package
dependency):

```bash
bunx playwright install chromium
```

## Run

```bash
bun run test:e2e
```

`playwright.config.ts` starts the server itself and stops it afterwards. It
never reuses a server that is already listening, because that server could be
the normal dev server on the normal local database.

Failures keep a trace under `e2e/test-results/`, which is gitignored; open one
with `bunx playwright show-trace <file>`.

## Why e2e cannot touch your local dev database

`bun run seed` writes to `.wrangler/state` by default — the same D1 that
`bun run dev` reads. Running the suite against that used to add demo profiles to
whatever you had open locally, and the specs edit them, so it also changed them.

Instead, `e2e/server.ts`:

1. creates a fresh directory with `mkdtemp` under the OS temp dir;
2. runs the real migrations and `scripts/seed.sql` against it with
   `wrangler d1 … --local --persist-to <dir>` (both wrangler and miniflare store
   state under `<dir>/v3`, so the two agree on where the database is);
3. starts the Astro dev server through `dev()` from `astro`, with
   `adapter: cloudflare({ persistState: { path: <dir> } })` so miniflare's D1,
   KV and R2 all live in that directory;
4. deletes the directory from a synchronous `exit` handler, so a normal stop
   and Playwright's SIGTERM (see `gracefulShutdown` in `playwright.config.ts`)
   both clean up.

It uses the programmatic API rather than `astro dev` because `persistState` is
an adapter option and the CLI has no flag for it. The property to preserve is
that nothing under `.wrangler/` is ever opened: after a run, `git status`
should show nothing new outside `e2e/test-results`.

## How the browser is signed in

A headless browser has no wallet, so `support.ts` mints the session cookie
directly with `issueSession` and the fixed dev-only secret that
`sessionConfigFromEnv` falls back to when `SESSION_SECRET` is unset. That is
only possible against a dev server; a deployment with a real secret cannot be
signed into this way, which is the property being relied on.
