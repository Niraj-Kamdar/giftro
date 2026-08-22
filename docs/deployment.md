# Deployment

How `giftro.fun` is deployed, what went wrong getting there, the auth surface,
and the configuration a deployment needs to actually work.

- **Account** `metasquare.uae@gmail.com` — `bbc6403d5f520246c0152e54e771f436`
- **Zone** `giftro.fun` — `6e730f00c17f34ea0d46a5eb7a5a61ab`
- **D1** `giftro` — `cde2ffd8-1461-4f23-83e1-d27f6ab7a38d`
- **KV** `giftro-session` — `734af79c3d1d4854aaf4e2ed0ac763be`

```bash
bun run build      # MUST run before deploy — see "Config is a build input" below
bunx wrangler deploy
```

Current: **1067.88 KiB gzip** against the free plan's 3072 KiB limit, 24 ms
startup.

---

## 1. Issues hit during the first deploy

### 1.1 Worker exceeded the 3 MiB free-plan size limit

**Symptom.** `wrangler deploy` failed validation at 3429.85 KiB gzip. The five
largest modules were `resvg.wasm` (1341 KiB) and four wallet chunks —
`useActiveWallet`, `transaction`, `toViemAccount` — ~2.6 MB of Privy, Solana
wallet-adapter and Umi/Core.

**Root cause.** A Worker uploads as **one script**. There is no browser-style
runtime chunk fetching, so wrangler must physically include every module
reachable by *any* import — static or dynamic — because a future `import()`
has nowhere else to fetch from.

`React.lazy` defers **execution**, not **reachability**. Two lazy boundaries
sat under `Sheet`, which is `client:load` and therefore server-rendered:

```
Sheet.tsx       → MintLauncher  → lazy(MintDialog)    → useMint → mint/transaction.ts
sheet/Shell.tsx → AccountControl → lazy(WalletProvider)
```

Neither ever resolves during SSR — both are behind a client-only ownership
check — but both were bundled anyway. The `Shell → AccountControl` path is the
one that matters most: it is on **every** sheet, owner or not, and an earlier
analysis that looked only at `Sheet.tsx` would have missed it.

Note this was never a *client* bundle problem. The lazy boundaries were doing
their job for browsers; the free-plan limit simply measures something else.

**Fix.** `vite/ssr-client-only.mjs` — a Vite plugin that resolves
`providers/WalletProvider.tsx` and `mint/MintDialog.tsx` to a throwing stub in
the **SSR build only**. The client build is untouched and still gets the real
modules. No component changed.

Everything else that touches wallets — `Editor`, `Onboarding`, `AppShell` — is
already `client:only` and never entered the SSR graph.

The stubs **throw** rather than render null on purpose: the precondition they
rest on (nothing server-rendered can execute them) becomes enforced rather than
assumed. Adding a module to that plugin's list is a claim that must stay true.

**Result.** 3429.85 → 1067.88 KiB gzip. Commit `4e6c7ac`.

### 1.2 KV namespace provisioning failed on every deploy after the first

**Symptom.**

```
Provisioning SESSION (KV Namespace)...
✘ a namespace with this account ID and title already exists [code: 10014]
```

**Root cause.** The Astro Cloudflare adapter enables sessions against a KV
binding named `SESSION` but injects it **without an id**. Wrangler reads an
id-less binding as "provision this". The very first deploy attempt — the one
that then died on the size limit — succeeded in creating `giftro-session`, but
nothing wrote the id down. Every deploy after that tried to create a namespace
that already existed.

This failure was independent of the size problem and would have repeated
forever.

**Fix.** Declare `kv_namespaces` explicitly in `wrangler.jsonc` with the id of
the namespace that already exists. Commit `6c3c2cc`.

### 1.3 Config is a build input, not a deploy input

**Symptom.** Editing `wrangler.jsonc` and redeploying changed nothing. Worse,
`wrangler deploy --dry-run` appeared to confirm the fix, because a dry-run
never reaches the provisioning step — the absence of an error proved nothing.

**Root cause.** The adapter **compiles** `wrangler.jsonc` into
`dist/server/wrangler.json` at build time and points wrangler at it:

```
Using redirected Wrangler configuration.
 - Configuration being used: "dist/server/wrangler.json"
 - Original user's configuration: "wrangler.jsonc"
```

**This is the single most important operational fact in this document.**
Any change to `wrangler.jsonc` requires `bun run build` before it takes effect.
That includes flipping `SOLANA_CLUSTER` to `mainnet-beta` and filling in the
Access vars — a redeploy alone silently ships the old config.

Verify what will actually deploy:

```bash
grep -o '"kv_namespaces":\[[^]]*\]' dist/server/wrangler.json
```

### 1.4 Local D1 split into two databases

Replacing the placeholder `database_id` with the real one changed the hash
miniflare derives its local sqlite filename from, so `wrangler dev` opened a
**fresh empty** database. The original dev data still exists under the old
hash in `.wrangler/state/v3/d1/miniflare-D1DatabaseObject/`. Not a
production issue, but it explains a local "no such table: profile".

---

## 2. Auth surface

**The requirement — no ungated create/update/delete — is already met.** Every
mutating endpoint authenticates. This was verified by reading each handler, not
inferred.

> `CLAUDE.md` said `/<handle>/edit` was ungated and that "the gate belongs in
> the PATCH/DELETE handlers when it lands". It had landed; that paragraph is
> now rewritten to describe the two layers below.

| Endpoint | Method | Gate |
|---|---|---|
| `/api/profile` | POST | `resolveAuthenticatedWallet` + one-profile-per-wallet |
| `/api/profile/:handle` | GET | public (a sheet is public) |
| `/api/profile/:handle` | PATCH, DELETE | `requireProfileOwner` |
| `/api/profile/:handle/quests` | GET | public |
| `/api/profile/:handle/quests` | POST | `requireProfileOwner` |
| `/api/quest/:id` | GET | public |
| `/api/quest/:id` | PATCH, DELETE | `requireProfileOwner` (quest → profile) |
| `/api/mint/:handle` | POST | `requireProfileOwner` |
| `/api/mint/quote` | GET | public (prices only, no identity) |
| `/api/org-request` | POST | `resolveAuthenticatedWallet` |
| `/api/admin/*` | all | Cloudflare Access JWT, `src/middleware.ts` |
| `/api/auth/nonce`, `/verify` | POST | public by nature (this *is* the login) |
| `/api/auth/session` | GET | returns 401 unauthenticated |
| `/api/search`, `/api/handle/:handle` | GET | public, read-only |
| `/api/og/:handle.png`, `/api/metadata/:id.json` | GET | public by design — unfurlers and wallets fetch these unauthenticated |

Two layers, in `src/lib/auth/`:

- `session.ts` — verifies the SIWS session cookie. Proves *which* wallet asks.
- `ownership.ts` — decides whether that wallet is *allowed*.

Verified live: `POST /api/profile` → `401 UNAUTHORIZED`,
`GET /api/auth/session` → `401`.

### Residual gaps — worth knowing, none currently exploitable

**1. Ownerless profiles are claimed by the first writer.**
`requireProfileOwner` treats `owner_id IS NULL` as "unclaimed" and assigns it
to whichever authenticated wallet mutates it first. That is a deliberate
migration path for pre-auth rows, and it is race-safe (the conditional UPDATE
matches at most one caller).

It is **not currently reachable in production**: `handleCreateProfile` always
writes `owner_id`, and the production database has no rows from before auth
existed. It would become reachable if rows were ever inserted directly via
`wrangler d1 execute`. Any such row is claimable by any signed-in wallet.

**2. `/<handle>/edit` renders for a signed-out visitor.** Resolved as far as it
can be. `Editor` always mirrored the ownership check client-side, so nobody was
ever handed an editor that 403s on save — the original wording here was wrong
about that. `isSignedInNonOwner` now adds a server-side redirect for a visitor
whose cookie proves they are somebody else, before the profile and its quests
are serialised into the page.

What is left is not a gap so much as a consequence: a signed-out visitor still
gets the page, because the owner arrives signed out and signs in on it. The
data in that HTML is the public sheet's own, so there is nothing there a
stranger could not read at `/<handle>`.

**3. `/admin` is currently unreachable.** `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`
are empty, and the gate fails closed — verified live, `/admin` → **403**. This
is correct behaviour, but the org-request queue cannot be worked until Access
is configured.

---

## 3. Environment and secrets

Three separate mechanisms, and mixing them up is how things silently break.

### 3.1 `vars` — plaintext, in `wrangler.jsonc`

Committed, visible in the dashboard, and **synced on every deploy**. A deploy
overwrites a *secret* of the same name, which is why nothing sensitive lives
here.

| Name | Production value | Status | Meaning |
|---|---|---|---|
| `SOLANA_CLUSTER` | `devnet` | ✅ set | `devnet` or `mainnet-beta`. Anything else disables minting entirely. |
| `GIFTRO_TREASURY` | `ARMfZBQW1ThM8GRbpSaiqBbwHpCW7JXfSrR65ivFEzWm` | ✅ set | Donation destination. Empty turns minting off. Must not be the System Program (`111…111`) — the runtime demotes it to read-only and the transfer cannot even simulate. |
| `GIFTRO_COLLECTION` | `""` | ✅ correct empty | **Must stay empty.** Minting into a Core collection needs the collection's update authority to co-sign, i.e. a server-held hot keypair. Nothing puts assets into a collection, so a value here rejects every honest mint. |
| `SOLANA_PUBLIC_RPC_URL` | `""` | ⚠️ **should be set** | The endpoint handed to **browsers**. Empty falls back to `https://api.devnet.solana.com`, which is aggressively rate-limited — fine for testing, not for real traffic. Must be `https://`. **Never** put the Helius URL here; its API key is in the path and this value is public. |
| `ACCESS_TEAM_DOMAIN` | `""` | ❌ **missing** | Cloudflare Access team domain, e.g. `yourteam.cloudflareaccess.com`. Empty ⇒ `/admin` 403s. |
| `ACCESS_AUD` | `""` | ❌ **missing** | The Access application's audience tag (hex, from the Access app). Empty ⇒ `/admin` 403s. |

Both Access vars must be set together, and **require a rebuild**, not just a
redeploy (§1.3). They are vars and not secrets deliberately: a deploy would
overwrite a secret of the same name.

### 3.2 Worker secrets — `wrangler secret put`

Not in any file. Set once, persist across deploys, never printed.

| Name | Status | Meaning |
|---|---|---|
| `SESSION_SECRET` | ✅ set | Signs the SIWS session cookie. Unset in production ⇒ empty secret ⇒ **every session rejected**, so every authenticated write fails. Local dev falls back to a fixed dev-only string, so no `.env` edit is needed there. |
| `SOLANA_RPC_URL` | ✅ set | The endpoint the **server** verifies mints through. **Must answer DAS methods** (`getAsset`) — the public `api.*.solana.com` endpoints do not, and verification fails `NOT_FOUND` against them. Currently a devnet Helius endpoint. Secret because provider URLs carry the API key. |

```bash
bunx wrangler secret put SESSION_SECRET
bunx wrangler secret put SOLANA_RPC_URL
```

Actual values are deliberately **not recorded in this file** — it is committed.
They live in `.dev.vars` (gitignored) for local use and in the provider
dashboard. `SESSION_SECRET` is freshly generated and stored nowhere else; if
it is lost, generate a new one — the only consequence is that existing sessions
are invalidated.

### 3.3 Build-time client vars — `.env`

**This is the one that can silently ship broken.**

| Name | Status | Meaning |
|---|---|---|
| `PUBLIC_PRIVY_APP_ID` | ✅ baked in | Privy application id. Read as `import.meta.env.PUBLIC_PRIVY_APP_ID` in `WalletProvider.tsx:57`. |

Astro inlines `PUBLIC_*` into the **client bundle at build time**, from `.env`
— which is **gitignored**. It is not a Worker binding and `wrangler secret put`
does nothing for it.

A build on a machine or CI runner without `.env` produces a site where every
wallet surface reads *"Wallet connect is not configured on this deployment"* —
with no deploy-time error, because from wrangler's perspective nothing is
wrong. The current deploy is fine (verified: the not-configured branch was
dead-code-eliminated, so a truthy id was inlined), but **anyone else building
this needs `.env` first**.

If the project moves to CI, `PUBLIC_PRIVY_APP_ID` must become a CI secret
written into `.env` before `bun run build`.

### 3.4 Bindings — no configuration needed

`DB` (D1), `SESSION` (KV), `ASSETS` and `IMAGES` are wired in
`wrangler.jsonc` or injected by the adapter. `ASSETS` never appears in
`wrangler.jsonc`, so its type is declared by hand in `src/env.d.ts` — as are
`SESSION_SECRET` and `SOLANA_RPC_URL`, since `wrangler types` only sees what is
in `wrangler.jsonc`.

---

## 4. Planned: a dedicated Rust worker for SVG → PNG

**Decision: OG image rasterisation moves to its own Rust Worker.** Not yet
implemented.

### Why

`resvg.wasm` is **1341 KiB — roughly 45% of the entire Worker script**, and by
a wide margin the largest thing in it. It arrives via `workers-og`, which
bundles satori and resvg together with vendored pre-compiled WASM.

It is not dead weight — `/api/og/:handle.png` genuinely needs it — but it is
carried by *every* request the Worker serves, including every sheet render and
every API call, when only one route uses it.

The current headroom (1067 of 3072 KiB gzip) means this is **not urgent**, and
§5 now removes the other reason it might have become urgent: the vendored WASM
was confirmed to execute on the edge, so this is not a rescue from a broken
path. It is an architectural cleanup that also buys back the largest single
item in the budget.

### The seam

The pipeline has a natural split, and it is not "move the OG route":

```
ogCard()  →  element tree  →  satori (+yoga wasm)  →  SVG  →  resvg (wasm)  →  PNG
└───────────────── stays in the Astro Worker ──────────────┘   └── Rust Worker ──┘
```

Only **resvg** moves. satori and yoga (87 KiB) stay, because they consume the
element tree that `ogCard.ts` builds out of the sheet's own pure derivations —
moving those would mean duplicating the card layout in Rust and letting the
share image drift from the sheet.

So the Rust worker's contract is deliberately narrow, and has nothing to do
with Giftro:

- **In:** an SVG document (POST body) plus width/height.
- **Out:** `image/png`.
- **Stateless.** No D1, no KV, no auth of its own.

resvg is a Rust crate natively, so `workers-rs` compiles it directly — no
vendored WASM blob, no Emscripten loader, and none of the `nodejs_compat`
`require('fs')` trouble documented in `src/lib/api/og.ts:5-11`.

### Wiring

A **service binding**, not a public HTTP endpoint — worker-to-worker, no
public URL to abuse as a free SVG rasteriser, and no extra latency hop through
the edge. `src/lib/api/og.ts` is already the only module that touches
`workers-og`, so the change is contained to that file plus the binding.

Fonts stay where they are: loaded from `env.ASSETS` and cached per isolate,
because satori — not resvg — is what needs them.

### Expected effect

Astro Worker drops ~1341 KiB uncompressed. The Rust worker is a separate
script with its own limit, and a resvg-only `workers-rs` build is far smaller
than the vendored bundle.

### Open questions before starting

- Does the SVG satori emits round-trip through resvg's Rust API identically to
  the vendored build? Font loading and text shaping are where this would
  differ, and the share card is text-heavy. explain this to user before implementing and wait for user answer
- Two deploy artifacts now. Deploy order, and what a version skew looks like.
- Keep `workers-og` as a fallback path, or commit fully? ans: commit fully

### Watch out

`astro.config.mjs:40` — `ssr.optimizeDeps.exclude: ['workers-og']`. The package
imports its WASM directly (no `?url`), which the Cloudflare Vite plugin
compiles ahead of time into a real `WebAssembly.Module`. If the dep optimizer
gets hold of it, that becomes a runtime `WebAssembly.instantiate()` which
workerd refuses to JIT. This line stays until `workers-og` is gone entirely.

---

## 5. Verified live

| Path | Result |
|---|---|
| `/` | 200 |
| `/robots.txt` | 200, correct disallows, `Sitemap: /sitemap.xml` |
| `/sitemap.xml` | 200 `application/xml` |
| `/admin` | **403** — Access gate failing closed, as designed |
| `/api/mint/quote` | 200 — Pyth SOL/USD live, tiers priced, treasury correct |
| `/api/auth/nonce` | 200 |
| `/api/auth/session` | 401 unauthenticated |
| `/api/search?q=…` | 200 |
| `/<handle>` | 404 on an empty database; 200 with the profile rendered, once one existed |

### The resvg WASM does execute on the edge

This was the one untested code path in the deploy, and the one most likely to
diverge between a local pass and workerd, given §4's optimizer landmine. It
does not diverge.

Verified by inserting a temporary profile straight into the production D1,
exercising the routes that need a row, and deleting it again:

| Path | Result |
|---|---|
| `/api/og/<handle>.png` | **200 `image/png`**, 47,771 bytes, 1200×630 RGBA — fonts loaded, text shaped, card correct |
| same, `If-None-Match` | **304** — the `rev`-derived ETag (`"og-<handle>-<rev>"`) matches |
| `/<handle>` | 200, profile in the HTML, `og:image` pointing at the route above |
| `/api/metadata/<id>.json` | 200 `application/json`, attributes derived correctly |
| `/api/search?q=…` | 200 with the row — so the FTS5 triggers from `0005` fire on a raw INSERT |
| `/<handle>/edit` | 200 signed out, which is the gate working as designed (§2) |

Two things worth copying if this is ever repeated. The row's `owner_id` was a
**sentinel that is not valid base58** (`deploy-verification-not-a-wallet`)
rather than `NULL` — a directly-inserted `NULL` row is claimable by any
signed-in wallet, per gap 1 above, and no real wallet can equal that string.
And deleting the row left `profile_fts` clean, confirmed by the search going
empty again: the `AFTER DELETE` trigger does its half of the sync.

---

## 6. Open items

1. ~~**Verify `/api/og/:handle.png` on the edge**~~ — done, 200 `image/png`. §5.
2. **Configure Cloudflare Access** — create the app, set `ACCESS_TEAM_DOMAIN`
   and `ACCESS_AUD`, **rebuild**, redeploy. `/admin` is dead until then.
3. **Set `SOLANA_PUBLIC_RPC_URL`** to a real browser-safe endpoint before any
   meaningful traffic.
4. ~~**Gate `/<handle>/edit`** as a page~~ — done, `isSignedInNonOwner`. See §2.
5. ~~**Fix the stale auth paragraph in `CLAUDE.md`**~~ — done.
6. **`SOLANA_CLUSTER` is `devnet`** — flip it, rebuild, redeploy once minting is
   verified end to end.
7. **The Rust OG worker** (§4), when the size budget or the architecture
   warrants it.
