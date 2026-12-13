# Dependency audit

`bun audit` reports every advisory in the lockfile. `scripts/dependency-audit.mjs`
turns that into a CI gate that fails only on **new high or critical** advisories:
known ones are accepted in `scripts/audit-baseline.json`, and everything else is
reported without failing. Removing an entry from the baseline is how an advisory
stops being accepted.

## Current state

After the X-074 follow-up sweep (2026-12-13) the lockfile carries **30
advisories (0 critical, 10 high, 17 moderate, 3 low)** across 8 packages, down
from 169 (3 critical, 69 high, 83 moderate, 14 low) across 37 packages. 47 of
the 57 baselined advisories were fixed by range-respecting updates and their
baseline entries removed.

## What remains baselined, and why

All ten remaining high/critical advisories are **exact transitive pins** inside
Cloudflare tooling. Bun cannot move them without an override that crosses a
declared range, which is a larger change than this slice should make:

| Advisory | Package | Pinned by | Fixed in |
|---|---|---|---|
| GHSA-rgj7-g3m4-5g8c, GHSA-wq5f-xc86-pv6w | sharp | `miniflare` pins `sharp@0.35.2` | 0.35.5 |
| GHSA-2m5v-pch6-74hx, GHSA-4w7w-5xrc-9h26, GHSA-qrxm-fqhp-jwvm, GHSA-rfgv-xxqx-mfg5, GHSA-w293-vg96-wgc3, GHSA-xjj6-f33q-929c | undici | `miniflare` pins `undici@7.29.0` | 7.30.1 |
| GHSA-37g9-w4hg-h9qr | ws | several `^8` parents resolve `ws@8.21.0` | 8.23.0 |
| GHSA-mrhx-c7xc-m3w5 | zod | `@cloudflare/vitest-pool-workers` pins `zod@4.4.3` | 4.6.6 |

A global `ws` override would also drag the `ws@7` copies used by
`react-native`, `jayson` and WalletConnect across a major, and the zod fix means
moving the pool-workers package across a `0.x` minor (breaking by semver). The
sharp/undici pins sit under workerd's own runtime, where a native image or HTTP
stack swap is riskier than the advisory. Revisit when the Cloudflare packages
move their pins.

## Version pins

Two upgrades were reverted because they break the gates in this environment:

- `wrangler` is pinned to **4.122.0**. With 4.173.1, `wrangler types` fails under
  Bun: it spawns miniflare and fetches `http://dummy.invalid/...`, which Bun's
  fetch tries to resolve for real (`getaddrinfo ENOTFOUND dummy.invalid`).
- `overrides["@cloudflare/vite-plugin"]` is **1.52.0**. With 1.72.2 (what
  `@astrojs/cloudflare` 14.4.11 asks for), every prerender request during
  `astro build` times out (255 `TimeoutError: The operation timed out.`); 1.52.0
  builds cleanly. Revisit when the plugin is fixed.

Both should be dropped once the upstream regressions are resolved.
