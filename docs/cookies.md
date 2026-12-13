# Cookies and client-side storage

What Giftro puts in a browser, why, and what it deliberately does not. The
user-facing summary is the Cookies section of `/privacy`; this is the version
with the flags, the lifetimes and the code that sets them.

## The two cookies

| Name             | Set by                  | Purpose                                                                                                           | Lifetime  | Attributes                                                             |
| ---------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------- | --------- | ---------------------------------------------------------------------- |
| `giftro-session` | `POST /api/auth/verify` | Proves which wallet signed in. It is the whole session.                                                           | 30 days   | `HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS, `Path=/`, **host-only** |
| `giftro-nonce`   | `POST /api/auth/nonce`  | Ties one SIWS message to a nonce this server issued. Cleared by `/verify`, and spent in KV so a replay fails too. | 5 minutes | `HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS, `Path=/`, **host-only** |

Both are **essential**. There is no analytics, advertising or consent cookie,
so there is nothing for a consent banner to switch off.

### Host-only, on purpose

Neither cookie sets a `Domain` attribute, so the browser sends it to
`giftro.fun` and nowhere else. Giftro answers on one hostname: the signed-in
surface is `giftro.fun/app`, not `app.giftro.fun`. Widening the cookie to
`.giftro.fun` would hand the session to every subdomain the zone ever hosts.
`src/lib/auth/session.ts` (`cookieOptionsFromRequest`) is the only place that
would change, and `docs/adr/0002-single-origin-host-only-session-cookie.md` has
the full reasoning.

The cookie is `HttpOnly`, so JavaScript cannot read it - which is also why the
app never asks it to. The browser attaches it to same-origin requests and
`src/lib/api/client.ts` sends `credentials: 'same-origin'`.

### What the server keeps

The token is `address.exp.mac`: an HMAC-SHA256 over the address and expiry, not
a random id, so verification needs no database read. KV (`SESSION`) holds only
the short-lived things around it:

- spent sign-in nonces, for the 5-minute freshness window;
- rate-limit counters, per client and window;
- session revocations - a fingerprint of a revoked token, or a timestamp
  cutoff for every session of an address. Never the bearer token itself;
- the list of live sessions per address (a fingerprint, when it was created and
  last seen, and a short browser/OS summary) so `/settings` can show them and
  revoke the others. The raw user agent is never stored, and neither is the
  token.

Signing out clears the cookie and answers `{ ok: true }`, and also revokes that
token and drops it from the list. Deleting a profile revokes every session for
every wallet that controlled it; signing in with a different wallet revokes the
old cookie's token.

## What is not stored

- **No auth material in `localStorage`, `sessionStorage`, IndexedDB or the
  URL.** A token in storage survives the cookie's expiry and is readable by any
  script on the origin; a token in the URL leaks through history, logs and
  referrers. `src/components/providers/WalletSessionProvider.test.tsx` asserts
  storage and URL are untouched after sign-in.
- The one deliberate `localStorage` use is the pending mint confirmation
  (`giftro:pending-mint:<profile id>`), so a mint that confirmed on-chain but
  failed to record can be retried after a reload. It holds an asset id and a
  transaction signature, grants nothing, and is removed once the API accepts
  it. It is not auth material.

## Clearing them

- **Log out** in the app: clears `giftro-session` (and the pending nonce).
- **Browser settings**: both cookies are ordinary first-party cookies and can
  be deleted there. Because the session cookie is `HttpOnly`, a script cannot
  delete it either - only the app or the browser can.
- Expiry is enforced server-side as well (`exp` is inside the signed payload),
  so a cookie that survives past its `Max-Age` is still rejected.
