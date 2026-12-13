# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Giftro v2 is a shareable RPG-character-sheet profile page. A profile (`USER` or
`ORG`) posts quests and renders as `giftro.fun/<handle>`. The v1 product — a
generator for animated typing-effect GIFs — survives as the banner on the sheet,
and its animation pipeline is still live code (see below).

Auth, wallets and web3 are deliberately last. Issuance (memberships, attendance,
awards) is heading on-chain as batch-minted soulbound tokens, so it is something
the sheet reads from a wallet rather than something this database owns.

## Stack

Astro 7 with `@astrojs/cloudflare` — the Astro build *is* the Worker, so there is
no separate wrangler entrypoint. Cloudflare D1 for storage, React islands for
interactive pieces, Tailwind 4 via the Vite plugin.

Two things that changed recently and are easy to get wrong:

- `output` stays `'static'` (the default); routes needing the Worker opt in with
  `export const prerender = false`. `output: 'hybrid'` was **removed** in Astro 7.
- Bindings come from `import { env } from 'cloudflare:workers'`.
  `Astro.locals.runtime` was **removed** in adapter 14.

Local development needs no Cloudflare account — D1 runs in miniflare.

## Commands

```bash
bun install            # Install dependencies
bun run dev            # Astro dev server on http://localhost:4321
bun run build          # Astro production build
bun run check          # wrangler types + astro check (the real typecheck gate)
bun run lint           # ESLint
bun run test           # Vitest, all projects  (NOT `bun test` — that is bun's runner)
bun run test:watch     # Vitest in watch mode
bun run db:migrate     # Apply migrations to local D1
bun run cf-typegen     # Regenerate worker-configuration.d.ts
```

Deploying is `bun run build && bunx wrangler deploy`, and the build is **not
optional**: the adapter compiles `wrangler.jsonc` into `dist/server/wrangler.json`
and points wrangler at that, so editing a var and redeploying alone silently
ships the old config. `wrangler deploy --dry-run` will not catch it either.
`docs/deployment.md` is the full account.

`astro dev` runs **detached** and swallows its own output. When it fails to
start, the real error is only in `.astro/dev.log`. Use `astro dev stop`,
`astro dev status` and `astro dev logs` to manage it.

When a page 500s with *"The file does not exist at `node_modules/.vite/deps_ssr/
…?v=<hash>`"*, the dep-optimizer cache went stale — adding a route or an import
made Vite re-bundle and the running server still holds the old hash. Fix:
`astro dev stop && rm -rf node_modules/.vite && astro dev`. It is not a code
error, and it recurs whenever the SSR import graph grows.

## Architecture

### Pages

| Route | Rendering | What it is |
|---|---|---|
| `/` | static | Landing page; the primary action is claiming a handle. |
| `/new` | static | Onboarding wizard: handle → identity → banner. |
| `/app` | `prerender = false` | The signed-in surface: search, and what this wallet owns. `noindex`. |
| `/<handle>` | `prerender = false` | The public sheet, SSR from D1. |
| `/<handle>/edit` | `prerender = false` | Identity, banner and quest CRUD. |
| `/blogs` | `prerender = false` | Public blog index; publish state comes from D1, so it cannot be static. |
| `/blogs/[slug]` | `prerender = false` | One published post from `blogs/*.md`; 404 unless D1 says it is published. |
| `/admin` | `prerender = false` | The admin dashboard: ORG QUEUE, PROFILES, OVERVIEW, BLOGS. Behind Cloudflare Access. |

Three rules the routes follow:

- **A sheet is `client:load`, not `client:only`.** The page exists to be pasted
  into Discord and X, so the profile must be in the HTML. It hydrates cleanly
  because nothing on the sheet randomises before mount — `Scramble` seeds its
  state with the real text and only scrambles in an effect. Keep it that way.
- **Forms are `client:only`.** Nothing on `/new` or `/edit` is worth indexing,
  and `/new` is static, so it reads `?handle=` from `window.location` rather
  than `Astro.url` (which would be frozen at build time).
- **No island's entry chunk may statically import `WalletProvider`.** Mount it
  behind `React.lazy` and a click, the way `AccountControl` does. This is the
  same rule as the `transaction.ts` note under Minting, one level out, and it
  is the more dangerous half: that one is caught by the SSR size limit, this
  one is caught by nothing.

  `/app` wrapped its whole shell in `WalletProvider` and cost itself **2.9 MB**
  on the critical path — the provider chunk is only ~134 kB, but it statically
  pulls Privy's index, `useActiveWallet` and `toViemAccount`, i.e. the EVM half
  this Solana-only app never calls. Combined with `client:only`, which puts
  nothing at all in the initial HTML, that is a black screen until the whole
  thing lands. It looks exactly like a broken page, throws no error, and every
  chunk 200s. Fixed by reading `useSession` (the cookie: one GET, no wallet
  stack) and letting the header mount the provider on CONNECT — 299 kB.

  Watch for it whenever an island grows a wallet-shaped import. The check is
  `React.lazy` at the boundary, **not** whether the code merely *runs*: lazy
  defers execution, and this limit is about what is reachable.

**Giftro answers on one hostname.** The signed-in surface is `giftro.fun/app`,
not `app.giftro.fun` — `app` is in `RESERVED_HANDLES` so it cannot collide with
the `/<handle>` catch-all. That is an auth property, not just routing: a second
hostname needs `Domain=.giftro.fun` on the session cookie, which hands the
session to every subdomain the zone will ever host. The cookie is host-only.
If a second hostname is ever added, widen it in `cookieOptionsFromRequest`, and
note `verifySignIn` binds the SIWS message to the host that issued it.

`/<handle>/edit` is **gated by wallet ownership**, and the gate that counts is
in the PATCH/DELETE handlers — hiding the UI would leave the API just as open.
Two layers in `src/lib/auth/`: `session.ts` verifies the SIWS session cookie
and so proves *which* wallet is asking, `ownership.ts` decides whether that
wallet is *allowed*. `requireProfileOwner` compares against `profile.owner_id`.

The page and `Editor` mirror that check, in that order, and neither replaces
it. `isSignedInNonOwner` redirects a visitor whose cookie already proves they
are somebody else; `Editor` handles the rest client-side, because a signed-out
visitor might be the owner about to sign in. Both let an **ownerless** profile
through — `owner_id IS NULL` means the first authenticated write claims it,
which is the migration path for pre-auth rows and is race-safe by construction.

`/admin` and `/api/admin/*` are the exception, and are gated in
`src/middleware.ts` — one place, covering the page and the API together.

### The admin gate

Cloudflare Access fronts the admin paths; the Worker **verifies the token it
stamps** rather than trusting the header. Access runs on the zone, and the same
Worker answers on `*.workers.dev` where nothing runs in front of it, so a
presence check would be no gate at all. `src/lib/auth/access.ts` does RS256
against the team's published keys plus the application's audience tag —
`test/unit/access.test.ts` mints real tokens and tries the forgeries.

- Configure via `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` in `wrangler.jsonc`.
  They are **vars, not secrets**: a deploy overwrites a secret of the same name.
- It **fails closed**. Unset vars refuse every admin request.
- `import.meta.env.DEV` bypasses it, so local dev still needs no Cloudflare
  account. A production build served by `wrangler dev` 403s, which is correct.

### Data and API

Three layers, so request logic is testable without booting a Worker:

- `src/lib/validation/` — pure functions. Handle rules and request body parsing.
- `src/lib/db/` — D1 queries, row↔record mapping, `rev` bumping.
- `src/lib/api/` — handlers taking `(db, request)` and returning a `Response`.
- `src/pages/api/` — 3-line route files that wire `env.DB` into those handlers.

Routes, grouped (methods in parentheses):

- **auth** — `POST /api/auth/nonce`, `POST /api/auth/verify`,
  `GET /api/auth/session`, `POST /api/auth/logout`
- **profiles** — `POST /api/profile`, `GET|PATCH|DELETE /api/profile/:handle`,
  `GET|POST /api/profile/:handle/quests`, `GET|PATCH|DELETE /api/quest/:id`,
  `GET /api/handle/:handle`, `GET /api/search`
- **orgs** — `POST /api/org-request`
- **minting** — `GET /api/mint/quote`, `POST /api/mint/:handle`
- **public artifacts** — `GET /api/og/:handle.png`,
  `GET /api/metadata/:id.json`
- **admin** (Cloudflare Access) — `GET /api/admin/org-requests`,
  `POST /api/admin/org-request/:id`, `GET /api/admin/profiles`,
  `GET /api/admin/stats`, `GET /api/admin/blog-posts`,
  `POST /api/admin/blog-post/:slug`

Invariants worth not breaking:

- **The schema does not police handles.** SQLite compares TEXT case-sensitively
  and enforces only uniqueness; normalisation, charset and the reserved-word
  list all live in `validation/handle.ts`.
- **Every quest write bumps the owning profile's `rev`**, in the same `batch()`
  as the write. `rev` is what downstream cache keys derive from, so a quest edit
  must move it. An *empty* patch deliberately does not bump.
- `handle` and `kind` are fixed at creation; a PATCH naming them ignores them.
  The single exception is `approveOrgRequest`, which renames an incumbent to
  hand its handle to an org — moderation, not an edit.
- Handle lookups normalise but do not validate — an unclaimable handle is a 404,
  not a 400.

### Org requests

A person claims a handle; an organisation asks for one. `POST /api/org-request`
takes exactly a `POST /api/profile` body plus `contact` and `note`, stores the
whole draft in `org_request.payload`, and approval **replays it** — so an
approved org arrives with its identity and banner already built.

- **A request for a taken handle is accepted**, deliberately. That is how an org
  reports an impersonator, and `/new` unblocks its CONTINUE for orgs to allow it.
- Approving over a claimed handle **fails** unless the admin names `releaseTo`.
  The incumbent is then renamed (never deleted) in the same `batch()` that
  creates the org, and its `rev` bumps because its URL moved.
- Decisions are `WHERE status = 'PENDING'`, so a second one 409s.

Astro's CSRF protection rejects non-GET requests without an `Origin` header
(`Cross-site DELETE form submissions are forbidden`). Browsers always send it;
curl and scripts need `-H "origin: ..."`.

`src/lib/api/client.ts` is the browser side of the same API — it turns the
`{ error: { code, message, fields } }` shape into a field→message map a form
can hang off its inputs, so error handling is written once.

### Minting

A profile can optionally be minted as a **soulbound Metaplex Core asset** on
Solana. Free profile first, mint second — nothing on a sheet depends on it, and
`profile.mint` is `null` on almost every row by design.

The flow is quote → sign → verify → record, and the ordering is the security
property:

1. `GET /api/mint/quote` prices the tiers **server-side** off Pyth's SOL/USD
   feed. A client that picks its own exchange rate picks its own donation.
2. The **user's own wallet** signs one transaction containing both the asset
   creation and the donation transfer. There is no server keypair and no
   custody anywhere in this flow.
3. `POST /api/mint/:handle` re-reads the asset over DAS and records it only if
   the chain agrees: owned by the session wallet, frozen, not burned.

Things that will bite:

- **Soulbound is `PermanentFreezeDelegate` with `authority: { type: 'None' }`.**
  Nobody can ever thaw it — us included — which is what makes the claim honest.
  It also makes the asset non-burnable. `das.ts` *verifies* this rather than
  assuming it, because the asset id in the request body is the client's to pick.
- **`GIFTRO_COLLECTION` must stay empty.** Minting into a Core collection needs
  the collection's update authority to co-sign, i.e. a server-held hot keypair.
  The verifier honours the setting, but nothing puts assets *into* a collection,
  so setting it rejects every honest mint.
- **`SOLANA_RPC_URL` must answer DAS** (`getAsset`). The public
  `api.*.solana.com` endpoints do not, so verification fails against them with
  `NOT_FOUND`. It is a secret, not a var — provider URLs carry the API key.
- **The browser and server Helius keys are two different keys**, and swapping
  them breaks minting. `SOLANA_PUBLIC_RPC_URL` is a var because browsers read
  it anyway; what protects it is being **origin-gated to giftro.fun**, not
  secrecy. But `rpc()` in `das.ts` sends no `Origin` header at all, so a gated
  key answers the *server* with `401` on every DAS call. The public key must be
  gated, the secret key must not be, and neither may stand in for the other.
  The trap: `getHealth` returns 200 through the gate either way, so a gated key
  smoke-tests as healthy while every mint verification fails. `docs/deployment.md`
  has the measured matrix.
- **Metadata is keyed by profile id, not handle** (`/api/metadata/:id.json`).
  The asset stores that URL permanently and org approval renames incumbents, so
  a handle-keyed URI would orphan assets.
- **`src/lib/mint/transaction.ts` must never enter the SSR graph.** It is Umi
  plus the Core client — a ~370 kB chunk — and the sheet is `client:load`.
  `MintLauncher` reaches it through `React.lazy` + a dynamic `import()`; keep it
  that way, or every visitor downloads a minting stack to read a profile.
- Money is handled in **integer cents** end to end (`donation.ts`), and
  `usdCentsToLamports` rounds **up**. Never float dollars.

Everything except the transaction builder is pure and tested:
`test/unit/mint-{donation,price,das}.test.ts` and
`test/integration/mint-api.test.ts`.

### Sheet rendering

- `src/lib/sheet/view.ts` — **pure derivations**: XP, level, pinning, month
  labels, comm URLs, avatar seed. None of it is stored (see the migration for
  why), so it lives here where it can be tested without React or D1.
- `src/lib/sheet/banner.ts` — `banner_config` is opaque JSON by design, so
  **nothing reading it may assume a shape**. Every field is merged over
  `getDefaultConfig()` and range-checked, which is what keeps a malformed row
  from throwing inside a canvas draw call.
- `src/components/sheet/` — the panels, all props-driven. `Sheet.tsx` composes
  them from a `Profile` and its `Quest[]`.
- `src/components/forms/` — controls in the sheet's visual language, plus
  `IdentityForm` and `BannerForm`, which onboarding and the editor **share** so
  the two surfaces cannot drift on what a profile is made of.

Two things that will bite:

- `formatMonth` parses the ISO string rather than using `Date`.
  `new Date('2021-03-01')` is UTC midnight, which renders as FEB west of
  Greenwich. A stored date is a date, not an instant.
- `questHref` prefixes bare links with `https://`. The column stores links as
  typed (`github.com/x`), so this is needed for hrefs to work at all — and it
  is also the safety property, since the result always starts with `https://`.

### Animation Pipeline

The animation system has three stages:

1. **Step Generation** (`src/lib/animationEngine.ts`): Converts `AnimationConfig` into a sequence of `AnimationStep` objects (type, delete, append, prepend, pause). Steps define what happens but not timing.

2. **Frame Interpolation** (`src/lib/animationEngine.ts`): `interpolateFrame()` takes a frame index and returns `FrameState` (current text, cursor visibility, background frame). The `speed` config (1-10) determines frames per character.

3. **Canvas Rendering** (`src/lib/canvasRenderer.ts`): `renderFrame()` draws the complete frame to a canvas - background animation, text with glow effect, and blinking cursor.

### Background System

Background animations are both React components (for preview) and imperative render functions (for GIF export):

- `src/components/backgrounds/`: React components for live preview
- `src/lib/backgroundRenderer.ts`: Manages background state machine, delegates to render functions exported from components
- Each background type exports: `init*()`, `update*()`, `render*Background()` functions

Available types: `particle`, `matrix`, `gameoflife`, `plain`

### GIF Generation

`src/lib/gifEncoder.ts` orchestrates export:
1. Creates offscreen canvas
2. Initializes gif.js encoder with web workers
3. Loops through all frames, rendering each to canvas and adding to encoder
4. Returns blob when encoding completes

The gif.worker.js must be served from public directory.

GIF **export is not wired up anywhere**. `banner_url` and `og_url` are null on
every row, because nothing renders a file or uploads it to R2 yet. That is why
`BannerForm` omits the fps / playback-speed / compression controls and why the
sheet only shows the MARKDOWN copy button when a `banner_url` exists. Those
settings still round-trip through `banner_config` untouched, so they come back
when export lands.

### The v1 SPA (superseded)

The v1 generator's form now lives in `src/components/forms/BannerForm.tsx` —
same knobs, same update helpers from `components/form-sections/types.ts`,
rebuilt in the sheet's visual language. Its entry point (root `index.html`,
`src/main.tsx`) is deleted; the root `index.html` had to go because Vite serves
one for `/` by convention, which silently shadowed the Astro route.

Left in place but now unreachable: `src/App.tsx`, `components/Layout.tsx`,
`InputForm.tsx`, `AnimationPreview.tsx`, `GifControls.tsx`, and the presentational
half of `components/form-sections/` — `types.ts` there is still live. Delete
them when GIF export is rebuilt and it is clear nothing is worth salvaging.

### Key Types (`src/lib/types.ts`)

- `AnimationConfig`: Complete configuration for an animation
- `AnimationStep`: Single animation instruction (type/delete/append/prepend/pause)
- `FrameState`: Rendered state at a specific frame
- `BackgroundType`: 'particle' | 'matrix' | 'gameoflife' | 'plain'

## Testing

Vitest, three projects (`vitest.config.ts`). Tests live outside `src/` unless
they test a component, which belongs beside the component it renders:

| Project | Location | Environment |
|---|---|---|
| `unit` | `test/unit/**/*.test.ts` | node — pure functions |
| `integration` | `test/integration/**/*.test.ts` | real workerd + real D1 |
| `component` | `src/**/*.test.tsx` | jsdom |

`test/setup/` holds setup files, `test/helpers/` shared request builders.

Integration tests run the committed migrations via `readD1Migrations`, so schema
tests exercise exactly what ships. Migrations apply once per file, so each suite
truncates in `beforeEach` rather than re-migrating.

Prefer a committed test over an ad-hoc shell command — assertions should be
deterministic and re-runnable, and must never mutate the local dev database.

## Git Commiting
Always create atomic commits using Git
```
git add "changed files"
git commit -m "conventional commit with title and body"
```
## Chrome tool use
- Visit http://localhost:4321/ to check the dev server (Astro's default port —
  **not** 5173, which was the old Vite SPA server)
- `/blogs` is the public blog; `/admin` is the dashboard (dev bypasses Access)
- `/niraj` and `/ploy` are dev-database profiles to poke at, if they still exist
- Site updates automatically on changes
- You might need to reload sometimes
- A full-page screenshot makes the banner canvas look black — JPEG compression
  eats faint particles at that scale. Zoom into the canvas before concluding it
  is broken
- Start it with `bun run dev` if it is not already up; `astro dev status` says
