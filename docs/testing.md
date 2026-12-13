# Testing

Vitest for everything that can run in a process, Playwright for what needs a
browser. The table below is the whole map; the sections after it are the
policies that are easy to get wrong.

| Project | Location | Environment | What it is for |
|---|---|---|---|
| `unit` | `test/unit/**/*.test.ts` | node | Pure functions: validation, derivations, parsers, verifiers |
| `integration` | `test/integration/**/*.test.ts` | workerd + real D1/R2 | Schema, queries, API handlers |
| `component` | `src/**/*.test.tsx` | jsdom | React panels and controls beside the component |
| `sdk` | `packages/sdk/test/**/*.test.ts` | node | The standalone client package |
| e2e | `e2e/**/*.spec.ts` | Playwright + real dev server | The loop a person walks: claim → edit → share |

```bash
bun run test              # every Vitest project (NOT `bun test`)
bun run test:watch        # Vitest in watch mode
bun run test:e2e          # Playwright; needs `bunx playwright install chromium` once
bun run check             # wrangler types + astro check
bun run lint
```

Integration tests run the committed migrations through
`readD1Migrations`, so the schema under test is exactly what ships.
Migrations apply once per file, which is why each suite truncates in
`beforeEach` rather than re-migrating.

## Coverage floors

Coverage is opt-in and enforced one project at a time:

```bash
bun test/coverage-check.mjs              # measure every project and compare
bun test/coverage-check.mjs --only unit  # one project while iterating
bun test/coverage-check.mjs --update     # raise the floors to just below now
```

The floors live in `test/coverage-thresholds.json`, the policy is in
`test/coverage-check.mjs`, and CI runs the check. Two deliberate choices:

- **Istanbul, not v8.** v8 coverage needs the Node inspector, which workerd
  does not implement, so the integration project could not be measured at all.
- **One project per process.** Vitest 4 accepts a `coverage` block on each
  project but checks its thresholds against the merged run, where the lowest
  project would be hidden by the highest. The script runs each project alone.

`--update` is a ratchet: it raises a floor to just below the measured number
and refuses to lower one. A coverage drop is a regression to fix, not a new
baseline.

## Migrations converge

`test/integration/migrations.test.ts` (X-118) applies the real migration files
one at a time to an empty `DB_INCREMENTAL` and compares the final schema with
the `DB` the setup migrated from scratch. An existing deployment and a new one
must end up with the same database; if a migration is edited after it has been
applied somewhere, this is where that shows up.

## The devnet mint smoke

The stubbed-DAS tests cover every branch. One thing a stub cannot prove is that
the configured endpoint answers DAS at all, so there is a live smoke outside
the suite:

```bash
bun scripts/smoke/mint-devnet.mjs
```

It reads `SOLANA_RPC_URL` from the environment or `.dev.vars`, skips when it is
absent (the CI case), and exits 1 when the endpoint is reachable but refuses
`getAssetsByOwner` -- the 401 that `getHealth` hides. It never falls back to the
public devnet endpoint, which does not answer DAS.

## Load test

`scripts/load-test.mjs` (X-113) drives the two read paths that carry the
product -- `/api/search` and a sheet read -- with fixed concurrency for a fixed
duration and exits non-zero when a threshold is missed.

```bash
bun run dev                                    # or any target
bun scripts/load-test.mjs --base http://localhost:4321
bun scripts/load-test.mjs --only profile --concurrency 8 --duration 15
bun scripts/load-test.mjs --json
```

Defaults, which are local-dev sanity checks rather than an SLO:

| Threshold | Default | Why |
|---|---|---|
| p95 latency | ≤ 300 ms | A read on local D1 should be far under it |
| error rate | ≤ 1% | Non-2xx or a network failure |

Override with `--p95` and `--max-error-rate` for a staging target. Two things to
know before reading the numbers:

- **Search is rate-limited at 60 requests/minute per client.** An unpaced run
  measures the limiter, not the database, and the 429s count as errors on
  purpose: a request that was shed was not served. Use `--delay` to pace
  (`effective rps = concurrency * 1000 / delay`), e.g.
  `--concurrency 1 --delay 1100` for about 54/minute.
- Seed first (`bun run seed`) or the profile scenario is a 404. The seeded
  `demo-dev` measured p95 ≈ 80 ms at 4 workers on a dev server; the search
  endpoint at the same concurrency was almost entirely 429.

## Visual regression

X-110 has two halves, because jsdom cannot paint:

- **Component snapshots** (`src/components/sheet/themes.test.tsx`) pin each
  theme's data attributes and CSS custom properties. A snapshot update is a
  reviewable diff of the token contract, not a pixel.
- **Real screenshots** (`e2e/visual.spec.ts`) are opt-in, because baselines are
  platform- and font-dependent and the test writes to the seeded database:

  ```bash
  VISUAL=1 bun run test:e2e -- visual
  VISUAL=1 bun run test:e2e -- visual --update-snapshots   # regenerate
  ```

  Review a baseline update like a code diff.

## Flake quarantine

A flaky test is **quarantined, not deleted and not retried into silence**:

1. Skip it with a marker on the same or the previous line:
   `it.skip(/* quarantine: Q-001 */ ...)`
2. Add an entry to `test/quarantine.json` with the id, the test name
   (`<file> > <title>`), a reason, an issue link, an owner, `since` and
   `expires`.
3. Fix it before `expires` (14 days is the norm, 21 is the cap), or
   re-justify it with a new date and a comment on the issue.

`test/unit/quarantine.test.ts` enforces the mechanics: every skip marker has a
registry entry, every entry is used, and an expired entry fails the suite. That
last one is the point -- a quarantine that never expires is a deletion with
extra steps.

Retries are not a quarantine. Playwright already retries once in CI
(`retries: 1` in `playwright.config.ts`); Vitest does not retry, on purpose,
because a retry hides the flake from the registry.
