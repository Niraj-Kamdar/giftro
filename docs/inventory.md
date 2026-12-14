# Dependency and credential inventory

What this project depends on, and where every credential lives. Names and
locations only -- **no secret value is recorded here or anywhere in the repo**.

This exists so that a rotation, a leak, or an audit starts from a complete list
instead of `grep`. It covers four kinds of dependency:

- **Packages** -- direct npm dependencies in `package.json` (the lockfile and
  `docs/dependency-audit.md` cover what they resolve to and what is known bad).
- **Bindings** -- Cloudflare resources the Worker talks to, declared in
  `wrangler.jsonc` or injected by the adapter.
- **Environment and credentials** -- public vars, Worker secrets, and the one
  build-time client var.
- **External services** -- accounts with their own dashboards that hold a
  credential or bill for usage.

## Where the truth lives

| Source                      | What it declares                                                  |
| --------------------------- | ----------------------------------------------------------------- |
| `package.json` / `bun.lock` | Packages and their exact resolved versions                        |
| `wrangler.jsonc`            | Public `vars` and the KV/D1/R2 bindings                           |
| `.env.example`              | Every environment name, with empty values                         |
| `src/env.d.ts`              | Secrets and adapter-injected bindings `wrangler types` cannot see |
| `docs/deployment.md` §3     | What each one is for, and §3.6 the rotation plan                  |

The generated block below is checked in and verified in CI:

```bash
bun run inventory        # print it
bun run inventory:check  # fail on drift (CI runs this)
bun run inventory:write  # regenerate it in this file
```

`--check` also enforces the rules that keep the list honest: `.env.example`
never assigns a value, every var and secret appears there, a secret never
appears in `wrangler.jsonc` `vars` (a deploy would overwrite it), and every
name is classified. One known gap is reported as a warning rather than a
failure: `ANALYTICS_SALT` is declared in `src/env.d.ts` and documented in
[analytics.md](./analytics.md), but has no `.env.example` line yet.

## What is deliberately not here

- Values. Not even the public ones -- `wrangler.jsonc` is already the one place
  a public var is written down.
- The Cloudflare API token or the `wrangler` OAuth login: account credentials
  that never enter the repo.
- The Access application's client secrets and service tokens, the Helius/Pyth/
  CoinGecko keys, the Privy app secret, and the Solana fee-payer keys (there is
  no server keypair in the mint flow at all).

## External services

An account here is a thing to rotate, monitor and eventually pay for.

| Service             | Used for                                               | Credential                      | Where                                                                     |
| ------------------- | ------------------------------------------------------ | ------------------------------- | ------------------------------------------------------------------------- |
| Cloudflare          | Workers, D1, KV, R2, Access, Logpush, Images           | API token / OAuth login         | Not in the repo                                                           |
| Helius (Solana RPC) | Browser RPC (origin-gated) and server DAS verification | Two API keys, in a URL          | `wrangler.jsonc` (public, gated) and `wrangler secret put SOLANA_RPC_URL` |
| Pyth                | SOL/USD quote (primary)                                | `PYTH_API_KEY`                  | Worker secret                                                             |
| CoinGecko           | SOL/USD fallback                                       | `COINGECKO_API_KEY` (optional)  | Worker secret                                                             |
| Privy               | Wallet connect                                         | `PUBLIC_PRIVY_APP_ID`           | `.env` (public, build-time)                                               |
| GitHub              | CI, uptime probe, Dependabot, gitleaks                 | `GITHUB_TOKEN` (automatic)      | GitHub-managed                                                            |
| Metaplex Core       | Soulbound asset program                                | None -- the user's wallet signs | On-chain                                                                  |

## Credential hygiene rules

1. **A var is public.** Anything in `wrangler.jsonc` `vars` is in the repo and
   the dashboard. Only put a value there if publishing it is harmless.
2. **A secret goes through `wrangler secret put`.** Never into `wrangler.jsonc`,
   `.env.example`, a workflow file, or a test fixture.
3. **A deploy syncs `vars` over a secret of the same name.** That is why the two
   lists must not overlap -- and why `inventory:check` fails if they do.
4. **Rotate in the order in deployment.md §3.6**: create, install, rebuild if it
   is a var, verify, then revoke.
5. **`.dev.vars` and `.env` are gitignored.** They hold local copies; losing
   them costs a re-issue, not data.

<!-- inventory:start -->

_Generated by `bun scripts/inventory.mjs --write` from package.json, wrangler.jsonc,
.env.example, src/env.d.ts and docs/deployment.md. Do not edit by hand._

### Dependencies

Direct dependencies: 29. Direct dev dependencies: 26.
Transitive versions are the lockfile's business (`bun.lock`); advisories are in
[dependency-audit.md](./dependency-audit.md).

| Package                                           | Requested  |
| ------------------------------------------------- | ---------- |
| `@astrojs/cloudflare`                             | `^14.4.11` |
| `@astrojs/react`                                  | `^6.0.6`   |
| `@metaplex-foundation/mpl-core`                   | `^1.10.0`  |
| `@metaplex-foundation/mpl-toolbox`                | `^0.11.5`  |
| `@metaplex-foundation/umi`                        | `^1.6.0`   |
| `@metaplex-foundation/umi-bundle-defaults`        | `^1.6.0`   |
| `@metaplex-foundation/umi-signer-wallet-adapters` | `^1.7.0`   |
| `@privy-io/react-auth`                            | `^3.53.1`  |
| `@solana-program/memo`                            | `0.10.0`   |
| `@solana-program/system`                          | `^0.16.0`  |
| `@solana-program/token`                           | `^0.16.1`  |
| `@solana/wallet-adapter-base`                     | `^0.9.28`  |
| `@solana/wallet-adapter-react`                    | `^0.15.40` |
| `@solana/web3.js`                                 | `^1.99.0`  |
| `@tailwindcss/vite`                               | `^4.3.5`   |
| `ag-grid-community`                               | `^36.3.0`  |
| `ag-grid-react`                                   | `^36.3.0`  |
| `astro`                                           | `^7.5.1`   |
| `buffer`                                          | `^6.0.3`   |
| `framer-motion`                                   | `^12.43.0` |
| `gif.js`                                          | `^0.2.0`   |
| `gifsicle-wasm-browser`                           | `^1.5.19`  |
| `lucide-react`                                    | `^0.562.0` |
| `qrcode`                                          | `^1.5.4`   |
| `react`                                           | `^19.3.1`  |
| `react-dom`                                       | `^19.3.1`  |
| `simple-icons`                                    | `^16.41.0` |
| `tailwindcss`                                     | `^4.3.5`   |
| `workers-og`                                      | `^0.0.27`  |

<details><summary>Dev dependencies</summary>

| Package                           | Requested  |
| --------------------------------- | ---------- |
| `@astrojs/check`                  | `^0.9.12`  |
| `@cloudflare/vitest-pool-workers` | `^0.21.3`  |
| `@eslint/js`                      | `^9.39.5`  |
| `@playwright/test`                | `^1.66.0`  |
| `@testing-library/jest-dom`       | `^6.9.1`   |
| `@testing-library/react`          | `^16.3.3`  |
| `@types/node`                     | `^25.9.13` |
| `@types/qrcode`                   | `^1.5.6`   |
| `@types/react`                    | `^19.3.3`  |
| `@types/react-dom`                | `^19.3.0`  |
| `@vitejs/plugin-react`            | `^6.3.1`   |
| `@vitest/coverage-istanbul`       | `4.1.12`   |
| `@vitest/runner`                  | `^4.1.11`  |
| `axe-core`                        | `^4.14.1`  |
| `eslint`                          | `^9.39.5`  |
| `eslint-plugin-react-hooks`       | `^7.1.1`   |
| `eslint-plugin-react-refresh`     | `^0.4.26`  |
| `globals`                         | `^16.5.0`  |
| `husky`                           | `^9.1.7`   |
| `jsdom`                           | `^27.4.0`  |
| `lint-staged`                     | `^17.7.0`  |
| `prettier`                        | `^3.10.2`  |
| `typescript`                      | `~5.9.3`   |
| `typescript-eslint`               | `^8.75.0`  |
| `vitest`                          | `^4.1.12`  |
| `wrangler`                        | `4.122.0`  |

</details>

### Bindings

| Binding   | Kind                  | Resource                        |
| --------- | --------------------- | ------------------------------- |
| `SESSION` | KV namespace          | giftro-session                  |
| `DB`      | D1 database           | giftro                          |
| `MEDIA`   | R2 bucket             | giftro-assets                   |
| `ASSETS`  | Workers Static Assets | injected by @astrojs/cloudflare |
| `IMAGES`  | Cloudflare Images     | injected by @astrojs/cloudflare |

### Environment and credentials

No values, ever -- this table is names and locations only. What each one is for,
and what a leak costs, is in [deployment.md §3](./deployment.md#3-environment-and-secrets);
the rotation order is [§3.6](./deployment.md#36-rotation-plan).

| Name                    | Kind       | Declared in                                    |
| ----------------------- | ---------- | ---------------------------------------------- |
| `ACCESS_AUD`            | var        | .env.example, wrangler.jsonc                   |
| `ACCESS_TEAM_DOMAIN`    | var        | .env.example, wrangler.jsonc                   |
| `ANALYTICS_SALT`        | secret     | src/env.d.ts                                   |
| `COINGECKO_API_KEY`     | secret     | .env.example, docs/deployment.md               |
| `GIFTRO_COLLECTION`     | var        | .env.example, wrangler.jsonc                   |
| `GIFTRO_TREASURY`       | var        | .env.example, wrangler.jsonc                   |
| `PUBLIC_PRIVY_APP_ID`   | build-time | .env.example                                   |
| `PYTH_API_KEY`          | secret     | .env.example, docs/deployment.md               |
| `SESSION_SECRET`        | secret     | .env.example, src/env.d.ts, docs/deployment.md |
| `SOLANA_CLUSTER`        | var        | .env.example, wrangler.jsonc                   |
| `SOLANA_PUBLIC_RPC_URL` | var        | .env.example, wrangler.jsonc                   |
| `SOLANA_RPC_URL`        | secret     | .env.example, src/env.d.ts, docs/deployment.md |

<!-- inventory:end -->
