# Giftro Roadmap

> Product-engineering roadmap, revision 2, drafted 2026-12-13 against commit
> `0d9c7d2` on `feat/v2-foundation`. Basis: full repo review, `bun run test`
> (454/454 passing), `bun run build` (passing), `bun run check` (0 errors),
> `bun run lint` (4 errors), plus live checks of `giftro.fun`, `/blogs` and
> `/api/mint/quote`.
>
> Scope: **147 features** (F-001 … F-147) and **172 fixes** (X-001 … X-172).
> Only ~30 items are committed for the next 90 days; the rest is a ranked
> backlog, not a promise. Priorities are timing: **P0 = next 90 days**,
> **P1 = next 3–9 months**, **P2 = later**.
>
> Progress is tracked in `docs/roadmap-status.json` and reported by
> `scripts/roadmap-status.mjs`.

---

## 1. Strategy

### 1.1 Who it is for

| Segment | Job to be done | What they need from Giftro |
|---|---|---|
| **Builder** (primary) | "Show my work and be findable." | A sheet worth sharing, a handle, quests, badges, a number that means something |
| **Org / community** | "Recognise the people who show up and find new ones." | Issuance, events, member directory, analytics |
| **Organiser / recruiter** | "Who is real in this ecosystem?" | Search by skill, org, badge; verified claims |
| **Minter** | "Make my identity permanent." | A soulbound artifact on Solana at a fair price |

### 1.2 The wedge

Giftro is **not** competing with link-in-bio tools on links. It competes on
**third-party claims**. A badge is issued by an org, not typed by the person,
and that is the only thing in the product a user cannot fake. Everything else
(sheet, quests, Aura, mint) exists to make those claims visible, portable and
worth having.

**One-line positioning:** the Solana-native directory of people, where your
reputation is issued by communities rather than written by you.

### 1.3 The value loop

```
org joins → issues a badge (event, membership, award)
     ↑                       ↓
     │                person claims it
     │                       ↓
     │              sheet shows verified proof
     │                       ↓
     └──── directory search by org/badge ←── person shares the sheet
                             ↓
                    new people and orgs arrive
```

The loop is broken today after "person shares". Issuance does not exist, badges
do not exist, and Aura is a design doc. Phases 2–3 repair exactly that.

### 1.4 Business model

- Free forever to list, build and search.
- Paid: minting (network rent + optional donation), later org plans,
  premium themes and clearly-labelled featured placement.
- **Never** paid trust: no buying your own Aura without vesting and
  contestability, no paid verification, no paid rank.

## 2. Where we are

Strong: clear thesis, a real deployed product, solid architecture (pure
validation, D1 layer, API handlers), wallet auth with ownership gates, admin
Access gate, OG images, blog, 454 tests.

Fragile: the differentiator is unbuilt (no badges, no issuance, no org tooling),
there is no return reason (no notifications, no events, no Aura cycle), the
banner is unfinished (no GIF export), and the repo carries drift (v1 README,
`giftro.dev` references, dead SPA code, uncommitted work, no CI).

Missing: the org side of the marketplace, the trust-and-safety layer, mobile
polish, and any instrumentation to tell whether the bets are working.

## 3. Metrics

**North star: Weekly Active Giftros (WAG)** — profiles whose owner does
something meaningful in 7 days: edit, post a quest, claim or issue a badge,
share.

| Layer | Metric | 2-quarter target |
|---|---|---|
| Activation | new profile → identity + 1 quest + 1 share within 7 days | ≥ 40% |
| Retention | 4-week creator retention | ≥ 25% |
| Demand | weekly unique sheet views | week-over-week growth |
| Discovery | search → profile-open rate | ≥ 30% |
| Supply | active orgs issuing monthly | ≥ 10 |
| Trust | badges issued per active org per month | ≥ 10 |
| Money | mint conversion (minted / eligible) | ≥ 2% |
| Guardrail | sheet p75 TTFB / JS shipped | < 300 ms / < 300 KB |
| Guardrail | unauthorized writes / 5xx rate | 0 / < 0.5% |

Counter-metrics (must not get worse while chasing the above): time-to-first-
profile, wallet-connect abandonment, average page weight, support requests per
new user.

## 4. Prioritisation and capacity

- **P0** now (next 90 days) · **P1** next (3–9 months) · **P2** later
- **Size** S ≤ 1 day · M 2–5 days · L 1–3 weeks
- Score = user impact × confidence ÷ effort.

Capacity assumption: one full-time engineer plus agent support, roughly 15–20
M-equivalents per quarter after maintenance, support and incidents. That makes
the full backlog a 24–36 month programme. The committed horizon is always the
next two phases only.

## 5. Release plan

### Phase 0 — v2.1 "Clean slate" (weeks 1–2)

Goal: green gates, truthful docs, clean repo, baseline security.

- Lint and CI: X-001 … X-004, X-021, X-022.
- Docs truth: X-006 … X-012, X-024.
- Commit, push, tag: X-014, X-015, X-019, X-020.
- Baseline security: X-067 … X-071, X-077.
- Delete dead v1 code: X-005.

Exit: CI green on lint + check + test + build; no doc describes v1 as current;
clean working tree.

### Phase 1 — v2.2 "Core loop" (weeks 3–6)

Goal: a stranger gets value alone, on a phone, today.

- Finish the banner: F-005, F-006, X-162.
- Make sheets distinct: F-001 … F-004, F-018.
- Onboarding: F-025, F-026, F-028.
- Sharing: F-017, F-104, X-140.
- Feedback and analytics: F-016, F-013.
- Mobile and a11y: X-133, X-134, X-144, X-145.

Exit: claim → import → publish → share → see a visit, on mobile, with a
keyboard, no errors.

### Phase 2 — v2.3/v2.4 "Issuance and events" (weeks 7–14)

Goal: one real org issues real badges to real people.

- Org surface: F-054, F-055, F-056, F-073, F-074.
- Issuance: F-057 … F-062, F-070, F-071.
- Events: F-064, F-065, F-072.
- Discovery of badges: F-048, F-061.
- Trust: F-069, F-132.

Exit: a design-partner community issues ≥ 20 verified badges on devnet; a fake
badge fails verification; an event checks in 20 people with a QR code.

### Phase 3 — v3.0 "Reputation" (weeks 15–22)

Goal: the number means something and the directory is browsable.

- Identity scoring: F-076, F-077, F-078.
- Cycles: F-079 … F-083, F-085 … F-088.
- Discovery: F-036 … F-046, F-051.
- Explainability: F-089.

Exit: ≥ 50 minted profiles ranked, one full cycle resolved atomically,
methodology published, no unresolved dispute.

### Phase 4 — v3.1/v3.2 "Money and platform" (weeks 23–34)

Goal: revenue without corrupting the signal, and an API others build on.

- Mainnet: F-091, X-166.
- Monetisation: F-106 … F-108, F-110.
- Platform: F-115 … F-118, F-122.
- Growth: F-103, F-104, F-113.

Exit: mainnet mint succeeds end to end; first paying org; first external API
key; newsletter live.

### Phase 5 — v4.0 "Network" (continuous)

Goal: it stays trustworthy as it grows.

- Safety: F-126 … F-131, F-133.
- Operations: X-155 … X-172.
- Internationalisation: F-138, F-139.
- Quarterly a11y, performance and security audits.

## 6. Feature backlog

### A. Sheet and identity

| ID | Item | P | Size |
|---|---|---|---|
| F-001 | **Theme presets** — 3–5 skins so profiles stop looking identical | P0 | M |
| F-002 | **Custom accent colour** per profile, opaque JSON like `banner_config` | P2 | S |
| F-003 | **Layout variants** — standard, compact, showcase-first | P2 | M |
| F-004 | **Avatar image upload** with crop, R2-backed, seed avatar fallback | P0 | M |
| F-005 | **Banner GIF export → R2** — fills `banner_url`/`og_url`, restores hidden fps/compression controls | P0 | L |
| F-006 | **Banner preset gallery** so onboarding starts from something good | P0 | S |
| F-007 | **Free-form sections** beyond quests and comms | P2 | M |
| F-008 | **Quest media attachments** — screenshot, link preview, repo card | P1 | M |
| F-009 | **Quest drafts and scheduled publish** | P2 | M |
| F-010 | **Drag-and-drop quest ordering** instead of numeric sort | P1 | S |
| F-011 | **Per-quest visibility** separate from pinning | P2 | S |
| F-012 | **Preview-as-visitor** before publishing | P1 | S |
| F-013 | **Completeness meter** with the single next best action | P1 | S |
| F-014 | **Availability status** ("open to collab", "hiring") | P1 | S |
| F-015 | **Pronouns, location, timezone** fields | P2 | S |
| F-016 | **Private profile analytics** — views, referrers, link clicks | P1 | M |
| F-017 | **Embeddable sheet widget** via iframe and oEmbed | P1 | M |
| F-018 | **Rich quest details** — markdown body, longer blurb | P1 | M |
| F-019 | **Print/PDF profile export** (card export already exists) | P2 | S |
| F-020 | **Typography controls** for the sheet | P2 | S |

### B. Accounts and onboarding

| ID | Item | P | Size |
|---|---|---|---|
| F-021 | **Account settings** — wallet, email, sessions, danger zone | P0 | M |
| F-022 | **Multi-wallet linking** with a primary wallet | P2 | M |
| F-023 | **Session list and revoke-other-devices** | P2 | S |
| F-024 | **Optional email capture** for notifications and recovery | P0 | S |
| F-025 | **Import from GitHub or Linktree** to fill comms and quests | P0 | M |
| F-026 | **Starter templates** by persona (dev, creator, founder, community) | P0 | S |
| F-027 | **Handle suggestions** when the wanted one is taken | P2 | S |
| F-028 | **Persisted onboarding checklist** across sessions | P0 | S |
| F-029 | **Wallet QR and deep link** for mobile connection | P1 | S |
| F-030 | **Export my data** as JSON | P1 | S |
| F-031 | **Delete account** and release the handle | P1 | S |
| F-032 | **Handle rename** with a redirect from the old URL | P2 | M |
| F-033 | **Notification preferences** | P1 | S |
| F-034 | **Invite codes and beta waves** to control early supply | P2 | S |
| F-035 | **Email magic-link recovery** for a lost wallet | P2 | M |

### C. Discovery and directory

| ID | Item | P | Size |
|---|---|---|---|
| F-036 | **Skills/tags taxonomy** on profiles and quests | P1 | M |
| F-037 | **Advanced search filters** — kind, org, badge, skill, location | P1 | M |
| F-038 | **Sort options** — Aura, newest, recently active | P1 | S |
| F-039 | **Result cards** with a hover or focus preview of the sheet | P1 | S |
| F-040 | **Org directory** at `/orgs` | P1 | M |
| F-041 | **Org detail page** — members, badges issued, quests | P1 | M |
| F-042 | **Similar profiles** ("people like you") | P2 | M |
| F-043 | **Trending and new this week** | P2 | S |
| F-044 | **Leaderboard** for minted profiles only, per the Aura design | P1 | M |
| F-045 | **Saved searches** | P2 | S |
| F-046 | **Command palette** (⌘K) across people, orgs and pages | P2 | M |
| F-047 | **Random profile discovery**, building on `/random` | P2 | S |
| F-048 | **Badge-based discovery** ("who attended Devcon") | P1 | M |
| F-049 | **Weekly digest** page and newsletter | P2 | M |
| F-050 | **SEO landing pages** by skill and org | P2 | M |
| F-051 | **Search pagination and infinite scroll** (today it is hard-capped at 8) | P1 | M |
| F-052 | **"Open to work / hiring" filter** | P2 | S |
| F-053 | **City/region directory** | P2 | M |

### D. Badges, orgs and events

| ID | Item | P | Size |
|---|---|---|---|
| F-054 | **Org dashboard** to manage an org profile | P1 | L |
| F-055 | **Org member roles** — owner, issuer, viewer | P1 | M |
| F-056 | **Badge templates** for award, membership, attendance | P1 | M |
| F-057 | **Single issuance** by handle or wallet | P1 | M |
| F-058 | **Batch issuance** via CSV or paste | P1 | M |
| F-059 | **Soulbound badge mint** (Metaplex Core, permanent freeze) | P1 | L |
| F-060 | **Recipient claim flow** with wallet verification | P1 | M |
| F-061 | **Badge display on the sheet** plus its Aura contribution | P1 | M |
| F-062 | **Badge detail page** with on-chain verification | P1 | M |
| F-063 | **Metadata correction** without revoking (off-chain overlay) | P2 | M |
| F-064 | **QR check-in and claim codes** for events | P1 | M |
| F-065 | **Org event pages** — event, attendees, issued badges, recap | P1 | M |
| F-066 | **Issuance audit log** | P1 | S |
| F-067 | **Issuance API and webhooks** for orgs | P2 | L |
| F-068 | **Badge collections and grouping** across orgs | P2 | M |
| F-069 | **Org verification programme** (manual review, verified mark) | P1 | M |
| F-070 | **Compressed NFT batch issuance** to make attendance cheap | P1 | L |
| F-071 | **Gasless or sponsored issuance** so recipients need no SOL | P1 | M |
| F-072 | **Event RSVP and calendar export** | P2 | M |
| F-073 | **Org team invites** | P1 | S |
| F-074 | **Org analytics** — claims, views, attendance | P2 | M |
| F-075 | **Badge showcase on the OG card** | P2 | S |

### E. Aura and reputation

| ID | Item | P | Size |
|---|---|---|---|
| F-076 | **GitHub linking** and a multi-signal base score | P1 | L |
| F-077 | **X/Twitter linking** and score (data source unresolved) | P2 | L |
| F-078 | **On-demand Aura refresh** (never server-polled) | P1 | M |
| F-079 | **Vouch cycle engine** — snapshot, compute, atomic commit | P1 | L |
| F-080 | **VOTE budget issuance** (~10% of current Aura) | P1 | M |
| F-081 | **Paid VOTEs**, spendable on others only | P2 | M |
| F-082 | **Vesting Aura purchases** with a visibly provisional state | P2 | L |
| F-083 | **Voter accountability resolution** against the vouch delta | P2 | L |
| F-084 | **Aura history chart** on the sheet | P2 | S |
| F-085 | **Sybil guards** — wallet age, minimum Aura, one-human heuristics | P1 | M |
| F-086 | **Contest window UI** for provisional Aura | P2 | M |
| F-087 | **Admin cycle console** to snapshot, preview and commit | P1 | M |
| F-088 | **Aura breakdown panel** (base, badges, vouches, vesting) | P1 | S |
| F-089 | **Methodology page** explaining how the number moves | P1 | S |
| F-090 | **Endorsements** written by other people, distinct from votes | P2 | M |

### F. Minting and Solana

| ID | Item | P | Size |
|---|---|---|---|
| F-091 | **Mainnet launch** after end-to-end devnet verification | P1 | M |
| F-092 | **Mint receipts** with explorer links and verified status | P1 | S |
| F-093 | **Solana Pay donation QR** | P2 | S |
| F-094 | **Owned-assets view** in `/app` (what this wallet holds) | P2 | M |
| F-095 | **Cluster indicator** and an explicit devnet warning in the UI | P1 | S |
| F-096 | **Transaction retry and recovery UX** for dropped or expired signatures | P1 | M |
| F-097 | **Mint conversion analytics** (quote → sign → verify funnel) | P2 | S |
| F-098 | **Card on-ramp** for donations | P2 | L |
| F-099 | **Mint FAQ and education page** (soulbound, rent, donation) | P1 | S |
| F-100 | **Admin-configurable donation tiers** instead of a deploy | P2 | S |
| F-101 | **SNS `.sol` identity display** and lookup | P2 | M |
| F-102 | **Solana Actions/Blink** for minting from X or a wallet | P2 | M |

### G. Growth and monetisation

| ID | Item | P | Size |
|---|---|---|---|
| F-103 | **Referral attribution** for invites and shares | P2 | M |
| F-104 | **Platform share cards** (X, Discord, Telegram) with correct unfurls | P0 | S |
| F-105 | **Short links** for sharing | P2 | S |
| F-106 | **Featured placement**, explicitly labelled sponsored | P2 | S |
| F-107 | **Premium themes** | P2 | M |
| F-108 | **Org subscription plans** (issuance volume, seats) | P2 | L |
| F-109 | **Supporter wall and donation receipts** | P2 | S |
| F-110 | **Newsletter** | P2 | M |
| F-111 | **Embeddable badge widget** for personal sites | P2 | M |
| F-112 | **Community partner programme** | P2 | M |
| F-113 | **Public changelog and status page** | P1 | S |
| F-114 | **Launch waitlist** | P1 | S |

### H. Platform and developer

| ID | Item | P | Size |
|---|---|---|---|
| F-115 | **Public REST API v1** | P2 | L |
| F-116 | **OpenAPI spec and generated docs** | P2 | M |
| F-117 | **Org API keys** | P2 | M |
| F-118 | **Webhooks** (badge issued, profile updated) | P2 | M |
| F-119 | **TypeScript SDK** | P2 | M |
| F-120 | **RSS/JSON feeds** for blog and profiles | P2 | S |
| F-121 | **oEmbed endpoint** | P2 | S |
| F-122 | **Rate-limit tiers** for API consumers | P2 | M |
| F-123 | **Feature flags** for staged rollouts | P1 | S |
| F-124 | **Sandbox environment** for API consumers | P2 | M |
| F-125 | **Webhook signing and event schema** | P2 | S |

### I. Trust, safety and legal

| ID | Item | P | Size |
|---|---|---|---|
| F-126 | **Report and block** flows | P1 | M |
| F-127 | **Moderation queue** in admin | P1 | M |
| F-128 | **Admin audit log** for privileged actions | P1 | S |
| F-129 | **Handle reclaim policy** for inactive or squatted profiles | P1 | S |
| F-130 | **Impersonation review** flow | P1 | M |
| F-131 | **Terms and privacy pages** linked from the footer | P0 | S |
| F-132 | **Disputed badge flag and appeal** (on-chain badges cannot be revoked) | P1 | M |
| F-133 | **Sanctions screening** for crypto payments | P2 | M |
| F-134 | **Age policy** and content rules | P2 | S |
| F-135 | **Data retention policy** | P2 | S |

### J. Product UX, mobile and accessibility

| ID | Item | P | Size |
|---|---|---|---|
| F-136 | **PWA install and offline shell** | P2 | M |
| F-137 | **Mobile share target** | P2 | S |
| F-138 | **i18n scaffolding** (English first) | P2 | M |
| F-139 | **RTL support** | P2 | M |
| F-140 | **High-contrast theme** | P2 | S |
| F-141 | **Reduced-motion preference** respected everywhere | P1 | S |
| F-142 | **Onboarding tour** for first-time editors | P2 | S |
| F-143 | **Help centre** | P1 | M |
| F-144 | **Feedback widget** | P1 | S |
| F-145 | **In-app notifications inbox** | P1 | M |
| F-146 | **Email notifications** | P1 | M |
| F-147 | **Keyboard-shortcuts help** | P2 | S |

**Feature total: 147.**

## 7. Fix backlog

### A. Code health and repo hygiene

| ID | Item | P | Size |
|---|---|---|---|
| X-001 | Fix the `color.js` ESLint parse error (or delete/migrate it) | P0 | S |
| X-002 | Fix `ProfileGrid` `useMemo` React-compiler error | P0 | S |
| X-003 | Fix `ProfileGrid` `useCallback` React-compiler error | P0 | S |
| X-004 | Refactor `useAnimationFrames` setState-in-effect | P0 | S |
| X-005 | Delete dead v1 SPA code (`App`, `Layout`, `InputForm`, `AnimationPreview`, `GifControls`, presentational form-sections) | P0 | S |
| X-006 | Rewrite `README.md` for v2 (it still documents the GIF generator and `bun test`) | P0 | S |
| X-007 | Archive or rewrite `plan.md` (v1 plan) | P1 | S |
| X-008 | Fix `giftro.dev` → `giftro.fun` in `VISION.md` | P0 | S |
| X-009 | Fix `giftro.dev` → `giftro.fun` in the `CLAUDE.md` overview | P0 | S |
| X-010 | Update the `CLAUDE.md` page table (blogs, `/admin` tabs) | P0 | S |
| X-011 | Update the `CLAUDE.md` API list (auth, search, handle, OG, metadata, admin, blog) | P0 | S |
| X-012 | Correct the `CLAUDE.md` description of `/admin` (four tabs) | P1 | S |
| X-013 | Remove the duplicate `blog` entry in `RESERVED_HANDLES` | P0 | S |
| X-014 | Commit or discard the working-tree changes | P0 | S |
| X-015 | Push the unpushed Pyth price fix | P0 | S |
| X-016 | Add a `LICENSE` | P1 | S |
| X-017 | Add `CONTRIBUTING.md` | P2 | S |
| X-018 | Add `SECURITY.md` with a disclosure policy | P1 | S |
| X-019 | Add `CHANGELOG.md` and a real semver in `package.json` | P2 | S |
| X-020 | Tag a v2 release | P1 | S |
| X-021 | Add CI (lint + check + test + build on every push) | P0 | M |
| X-022 | Add Dependabot/Renovate | P1 | S |
| X-023 | Add issue/PR templates | P2 | S |
| X-024 | Move v1 GIF assets out of the root `assets/` or document them | P2 | S |
| X-025 | Add `packageManager` and `engines` to pin the toolchain | P1 | S |
| X-026 | Add `.editorconfig`, Prettier and a `format` script | P1 | S |
| X-027 | Add lint-staged plus a pre-commit hook | P2 | S |
| X-028 | Add `.env.example` documenting every var and secret | P1 | S |
| X-029 | Create a docs index and start ADRs for the big decisions | P1 | S |
| X-030 | Move `blog-todo.md` from the repo root into `docs/` | P2 | S |

### B. Correctness

| ID | Item | P | Size |
|---|---|---|---|
| X-031 | Blog index sorts by slug string, so `10-` lands before `2-`; sort by date/order | P1 | S |
| X-032 | Blog frontmatter lacks date, author, tags, reading time | P1 | S |
| X-033 | Add edge-case tests for search ranking and pagination | P1 | M |
| X-034 | Decide and document the ASCII-confusable gap (`rn`/`m`, `0`/`o`) | P1 | S |
| X-035 | Prove one-profile-per-wallet is a DB constraint, not just a check (race) | P0 | S |
| X-036 | Check the mint quote staleness boundary for off-by-one | P2 | S |
| X-037 | Add structured logs and an alert when both price sources fail | P1 | S |
| X-038 | Verify minting degrades, not dies, when one price source is down | P1 | S |
| X-039 | Verify DAS rejects burned, foreign-owned and unfrozen assets | P0 | S |
| X-040 | Clear the profile-grid debounce timer on unmount | P1 | S |
| X-041 | Fix banner canvas scaling on retina displays | P1 | S |
| X-042 | Test that malformed `banner_config` cannot throw inside canvas draw | P1 | S |
| X-043 | Session-expiry UX: a silent 401 should prompt reconnect, not fail blankly | P1 | M |
| X-044 | Audit wallet-disconnect for stale client state (session cookie vs client store) | P1 | S |
| X-045 | Add double-submit protection to profile/quest forms | P1 | S |
| X-046 | Roll back optimistic editor updates when the request fails | P1 | S |
| X-047 | API client falls back to a generic message for unknown error codes | P1 | S |
| X-048 | OG route should 404 (not 500) for an unknown handle | P1 | S |
| X-049 | Audit 404 vs the `[handle]` catch-all for non-profile paths | P1 | S |
| X-050 | Make org-request approval replay idempotent on retry | P1 | S |
| X-051 | Pin `rev` behaviour with tests: empty patch, quest write, org rename | P0 | S |
| X-052 | Test that quest links cannot produce a `javascript:` href | P0 | S |
| X-053 | Sitemap must exclude unpublished blog posts | P1 | S |
| X-054 | Cover the blog publish toggle's D1-failure path | P1 | S |
| X-055 | `profileUrl()` hardcodes `giftro.fun`; derive from site/env so preview and local are correct | P1 | S |
| X-056 | Search is hard-capped at 8 results with no pagination | P1 | M |
| X-057 | Search results omit `kind`, so orgs and users are indistinguishable | P1 | S |
| X-058 | `/random` uses `ORDER BY RANDOM()`, a full scan at scale | P2 | S |
| X-059 | `joinedOn` accepts future dates | P1 | S |
| X-060 | Comms are free-form; normalise known platforms and validate handles | P1 | S |
| X-061 | Admin tab state is not in the URL, so views are not deep-linkable | P2 | S |
| X-062 | ProfileGrid and OrgQueue lack fetch error states (StatsOverview and BlogPosts have them) | P1 | S |
| X-063 | Blog list has no pagination | P2 | S |
| X-064 | Sitemap omits static pages and published blog posts | P1 | S |
| X-065 | Verify robots.txt allows `/blogs` and disallows the private surfaces | P1 | S |
| X-066 | Replace the font `media="print"` onload hack with preload plus swap | P1 | S |

### C. Security and privacy

| ID | Item | P | Size |
|---|---|---|---|
| X-067 | Rate-limit `/api/auth/nonce` and `/verify` | P0 | S |
| X-068 | Rate-limit profile creation | P0 | S |
| X-069 | Rate-limit search | P1 | S |
| X-070 | Rate-limit mint quote and OG rendering | P1 | S |
| X-071 | Add CSP and standard security headers | P0 | S |
| X-072 | Plan rotation of the committed Helius dev key (public by design, still rotate) | P1 | S |
| X-073 | Add secrets scanning to CI | P1 | S |
| X-074 | Add dependency audit to CI | P1 | S |
| X-075 | Rotate the session on wallet switch | P1 | S |
| X-076 | Verify Origin/CSRF on admin fetch endpoints | P1 | S |
| X-077 | Enforce max lengths on comms labels, handles and quest fields | P1 | S |
| X-078 | Validate R2 uploads (MIME, size, magic bytes) when uploads land | P1 | S |
| X-079 | Make footer terms/privacy links point at real pages | P0 | S |
| X-080 | Revoke sessions when a profile is deleted | P2 | S |
| X-081 | Ensure error responses never echo internal details | P1 | S |
| X-082 | Prove auth nonces are single-use and replay-proof | P0 | S |
| X-083 | Add a SIWS domain-binding test across hosts | P1 | S |
| X-084 | Assert no auth material is persisted in localStorage or the URL (cookie only) | P1 | S |
| X-085 | Add middleware tests for the admin gate (allowed, forbidden, unconfigured) | P1 | M |
| X-086 | Add `security.txt` | P2 | S |
| X-087 | Document the cookie policy (session only, host-only, essential) | P1 | S |
| X-088 | Decide sanctions-screening approach before mainnet donations | P2 | M |

### D. Performance

| ID | Item | P | Size |
|---|---|---|---|
| X-089 | Add a bundle-size budget to CI (the 2.9 MB class of bug is caught by nothing today) | P0 | M |
| X-090 | Audit `client:load` vs `client:visible` per island | P1 | S |
| X-091 | Subset and preload fonts used in first paint | P1 | S |
| X-092 | Use the Cloudflare Images binding for avatars and OG assets | P2 | M |
| X-093 | Remove N+1 reads between profile and quests | P1 | S |
| X-094 | Cache sheet HTML with an ETag derived from `rev` and stale-while-revalidate | P2 | M |
| X-095 | Verify OG image CDN caching honours the ETag | P2 | S |
| X-096 | Check the FTS5 query plan on a large dataset | P2 | S |
| X-097 | Admin stats polls run full-table COUNTs; cache or aggregate | P2 | S |
| X-098 | Lazy-load AG Grid only when its tab opens | P1 | S |
| X-099 | Audit the landing page for unnecessary JS (it is static) | P1 | S |
| X-100 | Cap banner DPR and use OffscreenCanvas where supported | P2 | S |
| X-101 | Debounce and prefetch search requests | P1 | S |
| X-102 | Prefetch a profile on result hover/focus | P2 | S |
| X-103 | Add view transitions where navigation is frequent | P2 | S |
| X-104 | Evaluate streaming SSR for the sheet | P2 | M |
| X-105 | Audit `font-display` behaviour for the banner and display fonts | P1 | S |
| X-106 | Audit immutable cache headers on hashed assets | P2 | S |

### E. Testing and reliability

| ID | Item | P | Size |
|---|---|---|---|
| X-107 | Add Playwright e2e: claim → edit → share → quote | P1 | L |
| X-108 | Component tests for Sheet, Editor, Onboarding, AdminDashboard | P1 | L |
| X-109 | Add axe accessibility checks to component tests | P1 | M |
| X-110 | Visual regression snapshots for sheet themes | P2 | M |
| X-111 | API contract tests generated from the OpenAPI spec | P2 | M |
| X-112 | Mint integration test with a stubbed DAS plus one devnet smoke | P1 | M |
| X-113 | Load-test search and profile reads | P2 | M |
| X-114 | Test D1 failure paths (500s, never partial writes) | P1 | M |
| X-115 | Add error tracking (Sentry or Workers observability) | P1 | S |
| X-116 | Add uptime monitoring and alerts | P1 | S |
| X-117 | Document and automate D1 backup/export | P1 | S |
| X-118 | CI test that migrations apply from scratch and incrementally | P1 | M |
| X-119 | Set coverage thresholds per Vitest project | P2 | S |
| X-120 | Add a regression test for the 500-page routing fix | P1 | S |
| X-121 | Quarantine policy for flaky tests | P2 | S |
| X-122 | Seed/fixture script for local profiles and quests | P1 | S |
| X-123 | Test that every top-level route is in `RESERVED_HANDLES` (a new route can silently shadow a handle) | P0 | S |
| X-124 | Test the admin middleware gate end to end | P1 | M |
| X-125 | Test cookie options (host-only, secure, httpOnly, sameSite) | P1 | S |
| X-126 | Test sitemap completeness against the public route list | P2 | S |
| X-127 | Property-based tests for handle normalization and validation | P2 | M |
| X-128 | Require a D1 export before remote migrations | P1 | S |
| X-129 | Test the API error envelope shape across handlers | P1 | S |
| X-130 | Test admin permission boundaries per endpoint | P1 | M |

### F. UX polish

| ID | Item | P | Size |
|---|---|---|---|
| X-131 | Consistent loading skeletons across pages | P1 | S |
| X-132 | Empty states with a clear next action | P1 | S |
| X-133 | Mobile nav and tap-target pass | P0 | S |
| X-134 | Visible focus rings everywhere | P0 | S |
| X-135 | Inline field validation messages | P1 | S |
| X-136 | Toast feedback for save, copy and mint | P1 | S |
| X-137 | Polish the 404 and 500 pages | P2 | S |
| X-138 | Terminology consistency pass (giftro, profile, sheet, quest, badge, Aura) | P1 | S |
| X-139 | Locale-safe date and number formatting | P2 | S |
| X-140 | Share menu instead of copy-paste | P0 | S |
| X-141 | "Copied" micro-feedback | P2 | S |
| X-142 | Guidance when no wallet is installed | P1 | S |
| X-143 | Unsaved-changes warning in the editor | P1 | S |
| X-144 | Audit existing animations for reduced motion | P1 | S |
| X-145 | Fix contrast on muted text | P1 | S |
| X-146 | Keyboard-navigation audit | P1 | M |
| X-147 | Screen-reader labels and landmark audit | P1 | M |
| X-148 | Default social meta for pages that lack them | P1 | S |
| X-149 | Add favicon, apple-touch-icon and web manifest (old `vp` icons remain) | P1 | S |
| X-150 | Add `theme-color` and mobile browser chrome | P2 | S |
| X-151 | `/app` is `client:only`; add a real shell and loading state | P1 | S |
| X-152 | Add error boundaries with recovery actions | P1 | S |
| X-153 | Print styles for the sheet | P2 | S |
| X-154 | Enforce 44px minimum touch targets | P1 | S |

### G. Infrastructure and operations

| ID | Item | P | Size |
|---|---|---|---|
| X-155 | Add a staging environment and preview deploys | P1 | M |
| X-156 | Document the secret-rotation runbook | P1 | S |
| X-157 | Enable remote D1 backups | P1 | S |
| X-158 | Workers analytics dashboard | P2 | S |
| X-159 | Log drain | P2 | S |
| X-160 | Cron/queue setup for Aura cycles and digests | P2 | M |
| X-161 | Email provider binding | P1 | S |
| X-162 | R2 bucket and binding (unblocks banner, OG and avatars) | P0 | M |
| X-163 | KV session cleanup policy | P2 | S |
| X-164 | Feature-flag configuration | P1 | S |
| X-165 | Deploy/release script and checklist | P1 | S |
| X-166 | Mainnet config checklist (two Helius keys, treasury, cluster) | P1 | S |
| X-167 | Cost alerts on Cloudflare, RPC and Solana usage | P2 | S |
| X-168 | Define SLOs and error budgets | P2 | S |
| X-169 | Incident runbook | P1 | S |
| X-170 | Status page | P2 | S |
| X-171 | Disaster-recovery drill | P2 | M |
| X-172 | Dependency and secret inventory | P1 | S |

**Fix total: 172.**

## 8. Experiments (validate, do not build yet)

| # | Hypothesis | Method | Success signal | Kill signal |
|---|---|---|---|---|
| 1 | A real org badge increases sharing | A/B on badge display | share rate +20% | no difference after 4 weeks |
| 2 | QR attendance is the org hook | Run one meetup | ≥ 20 claims in 24h | < 5 claims |
| 3 | Search works without a wallet | Instrument `/app` | ≥ 30% search→open | < 10% |
| 4 | Orgs will pay for issuance | Pre-sell before building | 3 letters of intent | 0 after 20 conversations |
| 5 | Import beats manual entry | Prototype GitHub import | ≥ 50% of new users use it | < 10% |
| 6 | Leaderboard motivates edits | Minted-only leaderboard | WAG +10% for ranked | no change |
| 7 | Aura-gated votes resist sybils | Dry-run one cycle | < 5% suspicious votes | > 20% |
| 8 | X share card beats Discord | UTM by platform | X drives 2× clicks | equal or worse |
| 9 | Themes matter | Ship 3 themes | ≥ 30% pick non-default | < 10% |
| 10 | A hiring board is wanted | Landing-page waitlist | 50 signups | < 10 |
| 11 | Weekly digest gets opened | Email test | ≥ 35% open rate | < 15% |
| 12 | GIF export increases README usage | Track `banner_url` | ≥ 25% of profiles set one | < 5% |

## 9. Dependencies and sequencing

```
R2 + uploads ──► banner GIF export, avatar upload, OG artifact
org dashboard ─► issuance ─► claim ─► sheet badges ─► badge search
issuance ──────► events (check-in, recap)
badges + GitHub linking ─► Aura cycle ─► leaderboard ─► discovery
API keys ──────► public API ─► SDK ─► partner integrations
mainnet checklist ─► cluster flip ─► real money ─► org subscriptions
```

Blockers to clear early: R2 binding (X-162), CI (X-021), rate limits (X-067),
bundle budget (X-089), and the docs truth pass (X-006 … X-012) so the next
engineer is not misled.

## 10. What we will not build (yet)

- A general social network: feed, follows, DMs. The directory must prove a
  graph first, per `VISION.md`.
- Custody of user wallets or server-held mint keys. Ever.
- Transferable profile or badge tokens. Soulbound is the claim.
- An AMM or prediction market for Aura. The design doc defers it deliberately.
- A native mobile app before the web loop works on a phone.
- Multi-chain identity. ENS is research, not a commitment.
- Aura as a tradeable asset, or any pay-to-guarantee-outcome mechanic.
- Paid verification or paid rank. Trust is not a SKU.
- Custom domains per profile in v1. The handle is the identity.

## 11. Risks and kill criteria

| Risk | Why it matters | Mitigation | Kill criterion |
|---|---|---|---|
| Scope | 319 items, one maintainer | Two-phase horizon, monthly re-rank | If a phase slips 2×, cut it |
| Badge cold start | The loop needs orgs first | 3 design partners, events as the hook | < 3 orgs after 90 days → rethink |
| On-chain permanence | A wrong badge can never be burned | Staging, verification, dispute flag (F-132) | Any unmitigated permanent error |
| Devnet → mainnet | A wrong Helius key silently breaks every mint | Checklist X-166 and the measured matrix in `docs/deployment.md` | Any unverified mint on mainnet |
| Aura gaming | Reputation becomes a pump if rushed | Badges first, clip bounds, sybil guards | > 20% suspicious votes in a dry run |
| Bus factor | One author, one machine | CI, docs, backups, no local-only state | Any unrecoverable data loss |
| Monetisation | Minting is the only paid surface | Org plans, premium surfaces, never paid trust | No org interest after 20 pitches |
| Docs drift | Already real (`giftro.dev`, v1 README) | Phase 0 truth pass, docs in every PR | A doc claims v1 as current |

## 12. Definition of done and operating cadence

Every roadmap item ships with:

1. Code, plus tests at the right level (unit, integration, component).
2. Docs updated: `CLAUDE.md` if architecture changed, `docs/deployment.md` if
   config changed, this roadmap's status.
3. A migration with a backup note if data changes.
4. Accessibility and performance checks for UI work.
5. A changelog entry and the metric it is meant to move.

Cadence: weekly ship review, monthly re-rank, quarterly cut. One bet at a time;
do not start Phase 3 while Phase 2 is half-shipped.

## 13. Next ten things, in order

1. X-001 … X-004, X-021 (lint green, CI running).
2. X-006, X-008 … X-013 (docs truth).
3. X-014, X-015, X-020 (commit, push, tag).
4. X-067, X-068, X-071, X-077 (baseline security).
5. X-089 (bundle budget) so performance cannot regress silently.
6. X-162 + F-005 (R2 and GIF export) to finish the banner story.
7. F-001, F-004 (themes, avatar upload) to make sheets distinct.
8. F-025, F-026, F-028 (onboarding import, templates, checklist).
9. F-054, F-056, F-057 (org dashboard, badge templates, single issuance).
10. F-059, F-060, F-061 (soulbound mint, claim, display).

After 10, the product has a complete single-user loop and a real issuer loop.
Everything else compounds from there.
