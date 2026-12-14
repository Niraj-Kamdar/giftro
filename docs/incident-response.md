# Incident response

What to do when Giftro is broken, in the order to do it. Short on theory: the
first fifteen minutes are a checklist, the middle is a symptom index, and the
end is a postmortem that changes something.

## Principles

1. **Mitigate before you understand.** Roll back, fail over or disable the
   feature first; the root cause can wait until the site is up.
2. **One incident, one commander.** Even with two people: one decides, the
   other investigates.
3. **Write down times as you go.** The postmortem is impossible to reconstruct
   from memory, and the timeline is the part that finds the cause.
4. **Blameless.** The question is what made the mistake easy, not who made it.
5. **Never "fix" by deleting evidence.** Take a backup or a log excerpt first.

## Severity

| Severity | Definition                                        | Examples                                                          | Response                      |
| -------- | ------------------------------------------------- | ----------------------------------------------------------------- | ----------------------------- |
| **SEV1** | The product is unusable or data/keys are at risk  | Site down, sign-in broken for everyone, D1 corrupt, secret leaked | Drop everything; mitigate now |
| **SEV2** | A core surface is degraded or one feature is down | Minting fails, sheets slow > 2s, admin unreachable                | Same day                      |
| **SEV3** | Minor or cosmetic, a workaround exists            | One background type broken, OG card ugly                          | Next working day              |
| **SEV4** | No user impact                                    | A flaky test, a docs error                                        | Backlog                       |

Declaring one today: there is **no pager and no status page**
([deployment.md §9](./deployment.md#9-monitoring-and-uptime)). Open a GitHub issue titled
`SEV<n>: <symptom>`, notify the owner directly, and paste the issue link into
any public message. That issue is the incident record.

## First 15 minutes

```
[ ] Declare the severity and open the issue. Name a commander.
[ ] Is it us or the internet?    curl -sS -o /dev/null -w '%{http_code}\n' https://giftro.fun/
[ ] Is it new? Check the uptime workflow's last run and the Workers dashboard.
[ ] Did anything change?        bunx wrangler deployments list
[ ] See the errors:             bunx wrangler tail giftro --status error --format pretty
[ ] Stop the bleeding:          rollback, disable the feature, or restore (below).
[ ] Verify with the same probes the uptime workflow uses.
[ ] Write the timeline into the issue: what you saw, what you did, UTC times.
```

The four uptime probes are the quickest definition of "healthy":
`/` 200, `/api/search?q=giftro` 200, `/api/auth/session` **401** (a 200 here is
also wrong -- the gate should refuse an anonymous caller), `/api/mint/quote` 200.

## Rollback

Code is versioned independently of data, so this is usually the fastest fix:

```bash
bunx wrangler deployments list
bunx wrangler rollback <version-id> -m "SEV1: <why>"
```

It does **not** undo a migration or a `wrangler.jsonc` change -- config is a
build input ([deployment.md §1.3](./deployment.md#13-config-is-a-build-input-not-a-deploy-input)). If the deploy carried either, go to the
D1 section of [dr.md](./dr.md) instead.

## Symptom index

### The site answers 5xx, or nothing

1. Cloudflare status first: an edge or D1 incident is not ours to fix.
2. `bunx wrangler tail giftro --status error` -- read the stack, not just the status.
3. Recent deploy? Roll back.
4. D1 binding missing or database deleted? `bunx wrangler d1 list`.
5. Worker over a limit (CPU, size)? The dashboard's metrics show it.

### Sheets are 404 for everyone

A 404 is not a 500: the Worker is running and D1 answered. Check
`bunx wrangler d1 execute giftro --remote --command "SELECT count(*) FROM profile"`.
Zero rows means a wrong database or a restore gone wrong, not a routing bug.

### Sign-in is broken

- `/api/auth/nonce` 5xx → the worker is unhealthy; treat as above.
- Nonce issued but verify fails → `SESSION_SECRET` unset or rotated without a
  redeploy, or the request's host does not match the one that issued the nonce
  ([cookies.md](./cookies.md)).
- Cookie set but every request is unauthenticated → clock skew, or the cookie
  is not reaching the Worker (host-only; see [deployment.md §2](./deployment.md#2-auth-surface)).
- KV unavailable → sign-in should still work for new sessions; check the
  `[auth]` warnings in the log.

### Minting is broken

| Symptom                                                 | Look at                                                                                                          |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `/api/mint/quote` 503                                   | `[mint] <source> price unavailable` -- Pyth key rejected, then CoinGecko fallback                                |
| Quote prices 0 or wrong treasury                        | `GIFTRO_TREASURY`, `SOLANA_CLUSTER` in the built config                                                          |
| "Could not reach Solana" after a successful transaction | `SOLANA_RPC_URL` -- it must answer DAS `getAsset`, and must NOT be origin-gated                                  |
| Verification says NOT_FOUND for a real mint             | Wrong cluster, or a public RPC that does not do DAS                                                              |
| Button says minting is off                              | Treasury or cluster empty/invalid; see [deployment.md §3.1](./deployment.md#31-vars--plaintext-in-wranglerjsonc) |

Never "fix" a mint by changing the treasury or cluster without saying so: the
asset lives on whichever cluster signed it.

### Admin is 403 or redirects to a login page

- 403: `ACCESS_TEAM_DOMAIN` / `ACCESS_AUD` missing or wrong, or the token's
  audience is another application on the team. The gate fails closed.
- 302 to a login page from an API call: the Access session expired. Reload and
  sign in again.
- Access itself is down: Cloudflare status page.

### Rate limiting is blocking real people

429s come from `rate-limit` keys in KV. KV is fail-open, so a limiter outage should not
block anyone -- a 429 means the counter genuinely tripped. Check the policy in
`src/lib/security/rateLimit.ts`; do not delete KV keys to "fix" it without
understanding which window tripped.

### Data looks wrong, or rows are gone

**Stop writing first.** Treat it as SEV1.

1. Take a backup now if the database is readable: `bun scripts/backup-d1.mjs`.
2. Time Travel is the fast path: `bunx wrangler d1 time-travel info giftro`.
3. Otherwise the restore procedure: [dr.md](./dr.md) and
   [deployment.md §10](./deployment.md#10-backup-and-restore).

### A secret may have leaked

SEV1. Follow the rotation order in
[deployment.md §3.6](./deployment.md#36-rotation-plan) -- create, install,
rebuild if a var, verify, **then** revoke. Revoking first takes the feature down.
`SESSION_SECRET` rotation signs everyone out, which is the point.

### R2 media is 404

Check the binding is `MEDIA` (not `ASSETS`), the bucket still exists
(`bunx wrangler r2 bucket list`), and the object key in the URL. There is no
second copy -- see the gap in [dr.md](./dr.md).

## Communication

No status page yet (X-170). Until there is, one message per phase, in the same
place people already look (the GitHub issue, plus Discord/X for a SEV1):

- **Investigating** -- what is broken, since when, what is being done, next update time.
- **Mitigated** -- what changed, what still looks wrong.
- **Resolved** -- duration, impact, where the postmortem will live.

Say "some people" or "everyone", "read-only" or "writes failing" -- never guess.

## Postmortem

Within **5 working days** of a SEV1, **10** for a SEV2. Blameless, short, and
actionable. Template:

```markdown
# Postmortem: <title>

- Date / duration (UTC) / severity:
- Commander:
- Status: draft | final

## Summary

Two sentences a stranger can understand.

## Impact

Who was affected, what could they not do, how many requests/people.

## Timeline (UTC)

- hh:mm First signal
- hh:mm Declared, commander named
- hh:mm Mitigation attempted
- hh:mm Mitigated
- hh:mm Resolved

## Root cause

The trigger and the conditions that let it become an incident.

## Detection and response

How it was noticed (or not), and how long each phase took.

## What went well / what did not

## Action items

| Action | Owner | Issue | Priority |
```

Action items are the point; a postmortem with none is not finished.

## Maintenance

- This document is exercised by the DR drill ([dr.md](./dr.md)) for the data-loss half.
- After an incident, update the symptom index with whatever was missing -- that
  is how this stays useful.
- The SLO/error-budget policy is [slo.md](./slo.md).
