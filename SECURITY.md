# Security Policy

## Reporting a vulnerability

Use GitHub's **private vulnerability reporting** on this repository
(Security tab → Report a vulnerability). Do not open a public issue, and do not
include exploit details in a PR.

Useful reports include the affected route or file, reproduction steps, and what
an attacker gains. If private reporting is unavailable, contact the maintainer
through the links on `giftro.fun` before disclosing publicly.

This is a small project with no security SLA. Reports are handled on a best-
effort basis, usually within a week. Please allow time for a fix before public
disclosure.

## Scope

In scope:

- Authentication and session handling (SIWS, cookies, wallet ownership)
- Authorization bypasses (editing another profile or quest, admin endpoints)
- Minting flow (quote manipulation, accepting an unverified asset)
- Injection, XSS, CSRF, SSRF
- Secret exposure
- Abuse of public endpoints (rate-limit bypass, scraping, resource exhaustion)

Out of scope:

- The publicly readable Helius RPC key in `SOLANA_PUBLIC_RPC_URL`. It is a var
  on purpose and is protected by an origin gate, not secrecy. Reports about it
  being readable in the browser are expected; reports that the gate can be
  bypassed to spend the quota are in scope.
- Missing headers on endpoints that do not handle user data, unless they enable
  a concrete attack.
- Findings from automated scanners without a demonstrated impact.

## What we already assume

- Users' wallets are the identity; Giftro never holds keys.
- `SESSION_SECRET`, `SOLANA_RPC_URL`, `PYTH_API_KEY` and `COINGECKO_API_KEY`
  are Worker secrets.
- Admin routes are fronted by Cloudflare Access **and** verify the stamped JWT
  in `src/middleware.ts`.

## Supported versions

Only the deployed version on `giftro.fun` is supported. There are no maintained
older releases.
