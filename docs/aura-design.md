# Aura: reputation and credibility scoring

Design notes from an exploration session (2026-08-23), before any of this is
built. Captures the mechanism as it converged, the reasoning behind each
choice, and what's deliberately deferred. Nothing here is committed code —
treat this as the brief a future phase plan would work from.

## What aura is, and isn't

Aura is a **trust/credibility signal for the builder crowd** — software
developers, content creators, anyone who ships. It is explicitly not a
vanity/attention game (the outbid.lol / milliondollarhomepage.com model) —
the target is closer to `commonsmade.com/vouch` or `trustmrr.com`: "can I
believe this person's work is real."

The invariant that falls out of that framing, and that every mechanism below
has to respect: **you cannot pay to move your own number, only to back your
belief in someone else's, with real cost or contestability attached.**
Anything that lets money guarantee an outcome turns aura into a store, which
would undermine the exact thing it's meant to signal.

## Base score

Computed from linked accounts, not stored credentials:

- **GitHub** — a multi-signal matrix, deliberately not just commit count or
  repo count. Linking GitHub also enables pinning repos directly from the
  account into the profile.
- **X/Twitter** — similar idea; something like `app.sorsa.io` for an overall
  account score. Needs validation — official X API access is expensive
  (Basic tier pricing), so the actual data source is an open question, not
  a solved one.
- **Refresh is user-triggered, never server-polled.** Keeps the recurring
  cost at zero — there's no cron re-scoring every profile on a schedule.
  This mirrors the project's existing minting philosophy: nothing runs until
  a user asks for it.

## Vouching (the VOTE system)

Every cycle (proposed cadence: monthly), a profile receives VOTEs equal to
roughly **10% of its own current aura**. VOTEs can only be spent on *other*
profiles, up or down, never on yourself.

This is sybil resistant almost by construction: a fresh profile starts near
zero aura, so it mints almost no voting power. Farming aura first in order to
get meaningful votes second is slower than just being a legitimate builder.
No recursive trust computation (PageRank-style weighting) needed — the aura
gate on vote issuance does the same job much more cheaply.

**VOTEs can also be bought.** This was initially a concern (paid votes =
manipulation for hire), but it resolves cleanly once voter accountability
(below) exists: spending votes badly costs the spender regardless of whether
those votes were earned or purchased. Buying votes is buying *exposure to
that same risk*, not buying influence for free.

## Purchased aura: vesting, not landing

Aura can be bought directly, but a purchase doesn't apply instantly — it
**vests over time**. During the vesting window:

- The pending amount **shows immediately** and counts toward leaderboard
  rank right away. It has to be visible for the mechanism to work — nobody
  can contest what they can't see.
- It should be **visibly marked as provisional** (a vesting indicator, days
  remaining), not styled identically to earned aura. Otherwise the signal
  that invites scrutiny never reaches anyone watching the leaderboard.
- Real vouchers can vote it down before it locks in.

This is the same principle a prediction market uses (being wrong costs you)
implemented as existing vouch infrastructure instead of a market maker: money
buys a hearing, not a verdict. **Aura itself is never tradeable or resellable
— it's a score, not an asset.** Making it a tradeable instrument would
reintroduce the exact speculation dynamic the credibility framing rules out.

## Voter accountability

Voting well nudges your own aura up over time; voting badly nudges it down.
"Well" resolves against whether the target's net cycle outcome moved the
direction you voted — the cheapest available resolution signal, using
infrastructure that already exists (no external oracle).

This is theoretically circular for a small coordinated group (a vote ring
could manufacture the outcome it's judged against), but two things bound the
risk enough to not solve for it in v1:

1. Vote budgets are aura-gated. A ring's combined voting power is capped by
   however much real aura its members already hold — to manufacture a
   meaningful reward this way, they'd need real aura first, which is the
   same hard-to-fake problem they'd be trying to shortcut.
2. Scrutiny concentrates exactly where the stakes are. Nobody's watching a
   mid-tier profile closely enough to catch a quiet ring, but nobody's
   decisions hinge on that profile either. The place collusion would matter
   — top of leaderboard — is also where it's hardest to pull off, because
   that's where real vouchers with real reputations are watching.

If this becomes a real problem later, the fix is resolving voter correctness
against an independent signal (GitHub/X activity delta) instead of the
vouch-derived number the votes themselves move. Documented tradeoff, not an
oversight.

## Cycle resolution

```
target_delta = clip(cycle_vouch_for − cycle_vouch_against, ceiling, floor)
voter_delta  = clip(Σ(my_vote_to_other × result[+1/−1]), ceiling, floor)
```

- **1 net vote = 1 aura point**, before clipping. No extra weighting
  constant — the clip bounds do the actual regulating, which keeps this to
  one legible knob (the bounds) instead of several blind ones.
- **Clip asymmetrically**: a tighter ceiling on upside movement per cycle, a
  looser (but still present) floor on downside movement. Two separate risks
  drove this, not one:
  - *Uncapped upside* reopens the same flash-pump attack vesting was built
    to close, just through organic vote brigading instead of a purchase — a
    large enough coordinated push could catapult someone to the top in one
    cycle, indistinguishable from the vanity-leaderboard dynamic this design
    rules out.
  - *Uncapped downside* is a harassment vector, not just a gaming one —
    these are real people's public professional profiles. An unbounded
    floor means a single coordinated pile-on (deserved or not) could zero
    out years of legitimately earned aura in one cycle, a mark on a real
    person's actual reputation. A floor prevents an instant wipeout while
    still letting reputation erode faster than it builds, which matches the
    real-world intuition that trust is slow to earn and quick to lose.
  - A tie (equal for/against) naturally resolves to zero movement — no
    special-casing needed once the formula is additive.
- **Resolved atomically per cycle**: snapshot previous state, compute every
  profile's new aura in one batch, commit atomically. This is the same
  idiom already used for quest writes (`rev` bumped inside a single D1
  `batch()`) — cycle resolution is that pattern at a larger scale, not a new
  one.

## Monetization surfaces

Three, deliberately scoped so none of them let anyone buy their *own* number
without risk or contestability attached:

| Surface | Touches aura? | Why it's safe |
|---|---|---|
| Buy extra VOTEs (spend on others only) | Yes, same as organic vouches | Bad spending — bought or earned — costs the spender via voter accountability |
| Buy vesting aura for yourself | Yes, but provisional | Contestable during the vesting window; not guaranteed |
| Featured/boosted leaderboard placement | No | Explicitly labeled as sponsored reach, never a trust claim |

## Leaderboard

Visible and rankable only for **minted profiles**. Reuses the project's
existing mint-as-commitment pattern (`profile.mint` is null on almost every
row by design — free profile first, mint second) and gives the leaderboard
double duty as a real minting incentive, not just a feature bolted on top.

## Why no AMM or blockchain for the mechanism itself

Every piece above — vesting, vote issuance, cycle resolution — is scored
against D1 on a cycle cadence. None of it needs a market maker or on-chain
settlement to function. A chain only enters for:

1. Settling actual payments (already Solana-based, already has a mint flow).
2. Later, if the credibility layer needs to be portable/verifiable outside
   Giftro's own database — the "decentralized on-chain credibility layer"
   direction this is explicitly meant to lead toward, not start as.

## Deferred: futarchy / prediction market layer

Explored and deliberately **not** v1 scope. The idea: a two-sided market per
profile ("will net organic vouches be positive this month?"), resolving
against the same vouch-delta signal already computed, with real settlement
risk (stake YES/NO, losers pay winners, platform takes a rake).

The reason this is different from pay-to-boost, and worth revisiting later:
a genuine two-sided market only pays off if you're *right* — betting on an
undeserving profile is free money for whoever takes the other side, which
self-corrects. That's a fundamentally different mechanism from a guaranteed
purchase.

**If revisited**, the cleanest integration is a separate "momentum" signal
next to aura rather than feeding aura directly — aura stays the slow, hard-to
-fake, vouch-derived number; momentum is the fast, explicitly-speculative
one, visibly labeled as distinct (the way a stock's fundamentals and its
24h price action are both real but never confused for each other). Only
worth reconsidering once v1 has enough profiles and cycle history for a
market's resolution to mean anything.

**Trigger to revisit:** v1 aura/vouch system live with real profile activity
across several cycles, and either (a) demand for a speculative/trending
layer becomes clear, or (b) the on-chain credibility layer work starts and
this becomes the natural place to hang it.

## Open questions, not yet resolved

- X/Twitter data source: official API cost, Sorsa's actual access model, or
  an alternative — needs a real feasibility check before this is scoped as
  a phase.
- Exact vesting curve (linear? front-loaded contestability window?) and the
  specific clip percentages for ceiling/floor — product tuning, not
  mechanism design, can be decided once there's a v1 to tune against.
- Whether voter-accountability resolution ever needs to move off the
  vouch-derived signal (see circularity note above) — deferred until there's
  evidence it's actually being exploited.
