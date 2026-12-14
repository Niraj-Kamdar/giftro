# SLOs and error budgets

What "Giftro is working" means numerically, how much failure a month is allowed,
and what happens when it is used up. A target nobody measures is a slogan; every
SLI below names where its number comes from today.

## Scope

| Surface    | Examples                                                     | Why it matters                                        |
| ---------- | ------------------------------------------------------------ | ----------------------------------------------------- |
| Sheets     | `GET /<handle>`                                              | The product: a profile pasted into Discord and X      |
| Public API | `/api/search`, `/api/handle/:handle`, `/api/profile/:handle` | What other software reads                             |
| Auth       | `/api/auth/nonce`, `/verify`, `/session`                     | No session, no writes                                 |
| Minting    | `GET /api/mint/quote`, `POST /api/mint/:handle`              | Money-adjacent; a wrong answer is worse than an error |
| Admin      | `/admin`, `/api/admin/*`                                     | Operational, not customer-facing -- best effort       |

## SLIs and SLOs

Window: **rolling 30 days**, evaluated monthly. Percentages are of _valid_
requests; a 4xx caused by the caller is not an outage.

| #   | SLI                 | Definition                                                                      | SLO          | Error budget   |
| --- | ------------------- | ------------------------------------------------------------------------------- | ------------ | -------------- |
| 1   | Public availability | Uptime probes that answer the expected status (`/`, search, session=401, quote) | **99.9%**    | 43m 12s        |
| 2   | API availability    | Share of `/api/*` responses that are not 5xx                                    | **99.5%**    | 3h 36m         |
| 3   | Sheet latency       | p95 Worker duration for `GET /<handle>`                                         | **< 400 ms** | 10% of samples |
| 4   | API latency         | p95 Worker duration for `/api/*`                                                | **< 600 ms** | 10% of samples |
| 5   | Auth success        | `POST /api/auth/verify` non-5xx share                                           | **99.5%**    | 3h 36m         |
| 6   | Mint quote          | `/api/mint/quote` non-5xx share                                                 | **99%**      | 7h 12s         |

Latency targets are **initial and unproven**: the only measurement so far is
17.5 ms TTFB for a 213 KB sheet on local D1 ([deployment.md §11](./deployment.md#11-streaming-ssr-for-the-sheet-evaluated-not-enabled)).
After the first full month of production numbers, either tighten them or record
why they stay.

Deliberately **not** an SLO yet: mint _verification_ success. It depends on the
user's wallet and on the Solana network as much as on us, and we cannot separate
those causes yet. Its failures are tracked as an incident class instead
(`[mint]` log lines, [incident-response.md](./incident-response.md)).

## Error-budget arithmetic

For a 30-day month (43,200 minutes), a target of `x%` allows:

| Target | Budget  | Roughly                              |
| ------ | ------- | ------------------------------------ |
| 99.9%  | 43m 12s | one outage, or a month of slow burns |
| 99.5%  | 3h 36m  | six 30-minute incidents              |
| 99%    | 7h 12s  | a bad afternoon                      |

Burn-rate alert thresholds (multiwindow, the standard SRE pattern):

| Severity | Burn rate | Window | Means                               |
| -------- | --------- | ------ | ----------------------------------- |
| Page     | 14.4x     | 1h     | the whole month's budget in ~2 days |
| Page     | 6x        | 6h     | half the budget in ~2.5 days        |
| Ticket   | 1x        | 3 days | on track to exhaust it exactly      |

There is **no pager today** ([deployment.md §9](./deployment.md#9-monitoring-and-uptime)). Until there is, "page" means: open an
issue and notify the owner directly; "ticket" means: open an issue. The
thresholds are defined now so the alert destination is the only missing piece.

## Where the numbers come from

| Source                                             | Covers                                 | Keep                            |
| -------------------------------------------------- | -------------------------------------- | ------------------------------- |
| `.github/workflows/uptime.yml` (every 15 min)      | SLI 1                                  | GitHub Actions history, 90 days |
| Workers metrics dashboard                          | SLIs 2-4 (requests, 5xx, p95 duration) | Cloudflare's retention          |
| Workers Logs (`observability` in `wrangler.jsonc`) | 5xx grouping, which route              | Cloudflare's retention          |
| `[mint]` / `[auth]` log lines                      | SLIs 5-6 diagnosis                     | Workers Logs                    |
| D1 metrics                                         | saturation, not an SLO yet             | Cloudflare's retention          |

Nothing aggregates these automatically. Until a dashboard or query does,
evaluation is: open the Workers metrics graph for the window, read the 5xx rate
and p95, and compare with the table above.

## Exclusions

Counted as _not our failure_: planned maintenance announced in advance, 4xx
responses (except 5xx), 429 from the rate limiter, and requests from a single
client that is clearly abusive. **Not excluded:** a Solana RPC or Pyth outage.
Dependencies are part of the product's availability; a fallback that works is
the answer, not an exclusion.

## What happens when the budget is gone

1. **Freeze**: no deploy that is not a fix, a rollback or a security patch until
   the SLI is back inside its budget.
2. **Review**: run the postmortem from [incident-response.md](./incident-response.md)
   even if no single incident did it -- chronic burn is a finding too.
3. **Fix or re-baseline**: either address the cause or change the SLO in a
   commit that says why. Quietly ignoring it is the one option not allowed.
4. **At 50% burned in a week** (not exhausted): a lighter version -- review the
   top error source and decide whether to act now.

## Review cadence

- **Monthly**: fill in the measured numbers below, decide on latency targets,
  check the budget policy was followed.
- **Quarterly**: revisit whether the SLIs still describe the product, together
  with the DR drill ([dr.md](./dr.md)).

### Measured months

| Month      | SLI 1 | SLI 2 | SLI 3 p95 | SLI 4 p95 | Budget spent | Notes                                       |
| ---------- | ----- | ----- | --------- | --------- | ------------ | ------------------------------------------- |
| _none yet_ |       |       |           |           |              | First production month to be recorded here. |
