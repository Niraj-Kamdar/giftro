# Docs

The durable documentation. `CLAUDE.md` at the repo root is the working guide
for agents; this directory is what outlives a session.

| Doc | What it is |
|---|---|
| [roadmap.md](./roadmap.md) | Product-engineering roadmap: strategy, phases, and the ranked feature/fix backlog. |
| [roadmap-status.json](./roadmap-status.json) | Which roadmap IDs are done, in progress or blocked; `scripts/roadmap-status.mjs` reports it. |
| [deployment.md](./deployment.md) | How `giftro.fun` is deployed: Cloudflare config, auth surface, secrets, and the failure modes hit so far. |
| [dependency-audit.md](./dependency-audit.md) | The `bun audit` baseline: what is accepted, why, and the two dependency pins that keep the gates green. |
| [aura-design.md](./aura-design.md) | Aura, the reputation and credibility signal: base score, vouch cycles, vesting, leaderboard, and what is deferred. |
| [blog-content-editor.md](./blog-content-editor.md) | Deferred design for R2-backed blog content and an admin markdown editor. |
| [adr/](./adr/) | Architecture decision records — decisions that are expensive to reverse, with their reasoning. |
| [archive/](./archive/) | Historical material, kept for context but superseded. Includes the v1 GIF generator plan and its demo GIFs in [assets/v1/](./assets/v1/). |

Anything describing the current product should match the code. If a doc and
the code disagree, fix the doc (or the code) in the same change.
