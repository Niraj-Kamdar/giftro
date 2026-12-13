# Contributing

Giftro is a small, opinionated codebase. Read `CLAUDE.md` before changing
anything: it is the architecture brief, not just style advice.

## Setup

```bash
bun install
bun run dev        # Astro dev server on http://localhost:4321
```

Local development needs no Cloudflare account: D1, KV and the Worker run in
miniflare.

## Before you open a PR

Run the same gates CI runs:

```bash
bun run lint
bun run check      # wrangler types + astro check
bun run test       # Vitest (unit, integration, component)
bun run build
```

`bun test` is bun's own runner and will not run this suite. Use `bun run test`.

## Rules that are not negotiable

- **Test the behaviour, not the mock.** Integration tests run against real
  workerd and real D1 through the committed migrations.
- **Never mutate the local dev database from a test.** Each suite truncates in
  `beforeEach`.
- **Every quest write bumps the profile's `rev`** in the same `batch()`.
- **No island entry chunk may statically import `WalletProvider`.** Use
  `React.lazy` at the boundary.
- **`src/lib/mint/transaction.ts` must never enter the SSR graph.**
- **A gate that only covers the page is not a gate.** Mutating APIs enforce
  ownership themselves.
- **Secrets never go in `wrangler.jsonc` `vars`** unless they are public
  identifiers by design. A deploy overwrites a same-named secret.
- Comments explain *why*. The existing code is the style guide.

## Commits

Conventional commits, atomic:

```
feat(blog): render public blog pages gated by publish state
fix(mint): authenticate Pyth and fall back to CoinGecko
docs(deploy): record the two-key Helius split
```

## Roadmap

`docs/roadmap.md` is the product backlog. Work that maps to an item should
update `docs/roadmap-status.json` (mark the ID done in the same PR) so
`bun run roadmap` stays truthful.

## Reporting bugs and security issues

- Bugs: open an issue with the template.
- Security: do **not** open a public issue. See `SECURITY.md`.
