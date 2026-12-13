# 0002. One origin, and a host-only session cookie

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

Giftro's signed-in surface used to be reachable at `app.giftro.fun` as well as
`giftro.fun`. Serving two hostnames required the session cookie to carry
`Domain=.giftro.fun`, so it would be sent to both. That hands the session to
**every** subdomain of the zone — including any subdomain parked there later,
by anyone, for any purpose.

The split was unnecessary: `app` is in `RESERVED_HANDLES`, so `giftro.fun/app`
cannot collide with the `/<handle>` catch-all.

## Decision

Giftro answers on one hostname, `giftro.fun`. The session cookie is host-only
(no `Domain` attribute), and the middleware host rewrite that served the
subdomain is gone.

## Consequences

- Any future second hostname must widen the cookie in
  `cookieOptionsFromRequest`, not at individual call sites. That is a security
  decision, not a routing one.
- `verifySignIn` binds the SIWS message to the exact host that issued the
  nonce (`src/lib/api/session.ts`). A second host needs the same treatment or
  sign-in breaks on whichever host did not issue it.
- Subdomains are safe to park: none of them receive the session.
- The Worker still answers on `*.workers.dev`, where Cloudflare Access does not
  run in front of it. That is why the admin gate verifies the Access JWT itself
  (`src/middleware.ts`, `src/lib/auth/access.ts`) and fails closed, rather than
  trusting a header or a hostname.

## Alternatives considered

- **`Domain=.giftro.fun` cookie** — rejected: gives every current and future
  subdomain the session.
- **A separate cookie per hostname** — rejected: two sessions to keep in sync,
  and the nonce/host binding would have to be duplicated.
- **No cookie sharing, separate sign-in on the app subdomain** — rejected: a
  second wallet sign-in for no product benefit.
