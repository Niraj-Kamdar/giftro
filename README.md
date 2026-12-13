# Giftro

Giftro is a shareable RPG-character-sheet profile for people in web3. A profile
(`USER` or `ORG`) claims a handle, posts quests, and renders as one page at
`giftro.fun/<handle>` carrying its identity, links, work and badges. Because
organisations issue the badges, the sheet is also a directory of who is real in
an ecosystem — the part a person cannot fake about themselves.

## Stack

- [Astro 7](https://astro.build) with `@astrojs/cloudflare` — the Astro build is
  the Worker, so there is no separate wrangler entrypoint
- Cloudflare D1 for storage, React islands for interactive pieces
- Tailwind CSS 4 via the Vite plugin
- Solana and Metaplex Core for optional soulbound profile minting
- Vitest for unit, integration (real workerd + D1) and component tests

## Quickstart

```bash
bun install            # install dependencies
bun run dev            # dev server on http://localhost:4321
bun run test           # Vitest, all projects (NOT `bun test`)
bun run check          # wrangler types + astro check (the typecheck gate)
bun run lint           # ESLint
bun run build          # production build
```

Local development needs no Cloudflare account: D1 runs in miniflare, and
`.env` / `.dev.vars` supply the rest (copy the variable names from
`.env.example`). `bun run db:migrate` applies the migrations to the local
database.

## Docs

- [docs/roadmap.md](docs/roadmap.md) — strategy, release phases and the ranked
  feature/fix backlog
- [docs/deployment.md](docs/deployment.md) — how `giftro.fun` is deployed,
  configured and kept secure
- [docs/README.md](docs/README.md) — the index of everything else (Aura design,
  blog content editor, ADRs, archived v1 material)

`CLAUDE.md` at the repo root is the working guide for coding agents.

## Credits

Logo icon by [SVG Repo](https://www.svgrepo.com) — CC Attribution License.
