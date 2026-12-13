# 0001. Record architecture decisions

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

Giftro's expensive decisions are scattered across `CLAUDE.md`,
`docs/deployment.md` and commit messages. The reasoning is hard to find later,
and a rule learned from an incident (the host-only session cookie, the SSR
bundle limit) is easy to contradict by accident because nothing records *why*
it exists.

A roadmap entry is not the right home for this: it tracks work, not standing
constraints. We need a small, append-only record of the choices that are costly
to reverse.

## Decision

Record architecturally significant decisions as ADRs in `docs/adr/`, one file
per decision, numbered, and never rewritten after acceptance. A decision that
changes gets a new ADR that supersedes the old one.

"Significant" means costly to reverse: deployment topology, the auth model, the
data-ownership boundary, the security ordering of a flow. Not every refactor
needs one.

## Template

```markdown
# NNNN. Short title in the imperative

- **Status:** Proposed | Accepted | Superseded by NNNN
- **Date:** YYYY-MM-DD

## Context

What forces are at play? What went wrong, or could?

## Decision

What we chose, in one or two sentences.

## Consequences

What becomes easier, what becomes harder, and what must now always be true.

## Alternatives considered

What we did not choose, and why not.
```

## Consequences

- The reasoning behind a constraint survives the session that discovered it.
- Superseded decisions stay readable instead of being silently edited.
- A short ADR is better than a long one: if it needs a page of setup, the
  decision probably is not ready to be recorded.
