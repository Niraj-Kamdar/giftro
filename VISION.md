# Giftro — Vision

Built by Metasquare Labs. Live at `giftro.dev`; `giftro.net` to be registered as
a second entry point.

## What Giftro is

A character sheet for a person in web3. One page — `giftro.dev/<handle>` — that
carries who you are, what you're into, where to find you, and what you've done.

It is four things at once, and the framing is what makes it more than any one of
them:

- **An intro.** A name, a role, a line about yourself, an animated banner that
  types itself out.
- **A link hub.** Every handle and profile you own, in one place, with icons
  rather than pasted URLs.
- **A showcase.** Pin any project or piece of writing you want people to look
  at first. The rest still counts, it just isn't in the window.
- **A record.** Badges issued to you by the communities you belong to —
  memberships, attendance, awards.

The last one is the part nobody else has, and it is the reason the rest exists.

## Positioning: a dictionary of people in web3

Individually, a Giftro sheet is a nicer link-in-bio. In aggregate, it is an
index of who is in this space and which communities they belong to.

Badges are what make that index real. A person cannot issue themselves a
membership, an attendance or an award — an organisation does. So a sheet full
of badges is a sheet full of claims that someone else backed, and the graph
that emerges (person ↔ org) is the actual product:

- **Find people through communities.** Everyone an org has issued to.
- **Find communities through people.** Which orgs someone actually belongs to.
- **Find people like you.** Search and discovery across handles, orgs and
  badges — the thing that turns a page into a network.

Discovery is future work. It is not worth building before there are enough
sheets to search, but every schema decision made now should keep it reachable.

## Gamification: XP, levels, badges

Levelling is the hook that makes people keep the page current. Two sources of
XP, both of which count:

**What you post (quests):**

| | |
|---|---|
| Project | 500 XP |
| Content (writing) | 300 XP |

**What organisations issue (badges):**

| | |
|---|---|
| Award | 500 XP |
| Membership | 250 XP |
| Attendance | 100 XP |

1,000 XP is a level.

The principle: **more issuance is more proof of work, not less.** A person with
five awards from five orgs has more verified history than a person with none,
and the level should say so. Badges are not decorative — they are the part of
your XP that someone else vouched for.

Two things that deliberately do *not* move your level:

- **Pinning is curation.** Hiding a quest from the showcase doesn't deflate
  your XP; everything you've posted still counts.
- **Nothing decays.** XP earned is earned.

Only badge XP is currently unimplemented — issuance isn't built yet (see
below), so no sheet has any badges to score.

## Free to list, pay for aura

Listing is free, forever. Claim a handle, build the sheet, share the URL — no
wallet, no signup fee, no gate.

The one paid action is minting: generate an NFT and your profile is **etched
into Solana and bound to your account**. What you pay for is permanence and the
on-chain artifact — aura, essentially — not access to the product. Everything
the page does, it does for free without it.

Badge issuance goes on-chain the same way: batch-minted soulbound tokens, issued
by orgs, read by the sheet. Which is why the database doesn't own issuance —
the wallet does, and the sheet reads it.

## What exists today

| | |
|---|---|
| Sheets (`/`, `/new`, `/<handle>`, `/<handle>/edit`) | built |
| Quests, XP, levels | built |
| Org profiles and the org-request queue | built |
| Animated banner | built (GIF export not wired up) |
| Badges and issuance | not built — on-chain, soulbound |
| Minting | not built |
| Auth and wallets | not built — deliberately last |
| Search and discovery | not built — needs sheets first |

## Non-goals

- **Not a portfolio site.** The showcase is a highlight reel with a cap, not a
  full body of work.
- **Not a scoreboard between people.** Levels exist to make keeping your own
  page current feel worth it, not to rank the directory.
- **Not a social network yet.** Following, feeds and the moderation burden that
  comes with them wait until discovery proves there is a graph worth browsing.
- **Not gated behind a wallet.** Every step of the core product works without
  one, and always should.
