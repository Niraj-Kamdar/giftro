# E2E

Playwright drives the real app: an Astro dev server on `http://localhost:4322`
over the local D1, seeded by `bun run seed` first.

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

`playwright.config.ts` starts the server itself (`bun run seed && bun run dev --
--port 4322`) and stops it afterwards. If a server is already listening on
4322 it is reused, seeded or not. Failures keep a trace under
`e2e/test-results/`, which is gitignored; open one with
`bunx playwright show-trace <file>`.

## How the browser is signed in

A headless browser has no wallet, so `support.ts` mints the session cookie
directly with `issueSession` and the fixed dev-only secret that
`sessionConfigFromEnv` falls back to when `SESSION_SECRET` is unset. That is
only possible against a dev server; a deployment with a real secret cannot be
signed into this way, which is the property being relied on.
