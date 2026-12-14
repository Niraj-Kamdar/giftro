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

### One origin, and a host-only session cookie

Giftro answers on `giftro.fun` alone. The signed-in surface is `giftro.fun/app`,
not `app.giftro.fun` — `app` is in `RESERVED_HANDLES`, so it cannot collide with
the `/<handle>` catch-all, and the middleware host rewrite that used to serve
the subdomain is gone.

That is an auth property, not just a routing one. Supporting a second hostname
had required `Domain=.giftro.fun` on the session cookie, which handed the
session to **every** subdomain of the zone — including any that gets parked
there later, by anyone, for any purpose. The cookie is host-only now.

If a second hostname is ever wanted, widen the cookie in
`cookieOptionsFromRequest` rather than at the call sites, and note that
`verifySignIn` binds the SIWS message to the exact host that issued it
(`src/lib/api/session.ts`), so it needs the same treatment or sign-in breaks
on whichever host did not issue the nonce.

The full cookie policy — both cookies, every flag, lifetimes, and what is
deliberately *not* stored — is in [`docs/cookies.md`](cookies.md). The
user-facing summary stays on `/privacy`.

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
| `SOLANA_PUBLIC_RPC_URL` | Helius devnet, origin-gated | ✅ set | The endpoint handed to **browsers**. Empty falls back to `https://api.devnet.solana.com`, which is aggressively rate-limited. A Helius URL is only safe here if the key is **origin-gated to `giftro.fun`** in the Helius dashboard — the key is in the query string and every browser can read it, so the gate is the whole protection. It must be a *different* key from `SOLANA_RPC_URL` — see "Two Helius keys, not one" below. |
| `ACCESS_TEAM_DOMAIN` | `wild-waterfall-9a7d.cloudflareaccess.com` | ✅ set | Cloudflare Access team domain, **bare hostname, no scheme** — `access.ts` builds both the JWKS URL and the expected `iss` by interpolating it. Empty ⇒ `/admin` 403s. |
| `ACCESS_AUD` | `8aa1f2e7…6acba0` | ✅ set | The Access application's audience tag. Every application on a team is signed by the same keys, so this is the only thing separating a token minted for the admin app from one minted for any other app on the team. Empty ⇒ `/admin` 403s. |

The application must front **both** `giftro.fun/admin` and
`giftro.fun/api/admin` — Access only stamps its token on paths it sits in front
of, so covering just the page would leave the queue refusing an admin who is
signed in. One application covers both, which is what gives them one `aud`.

One wrinkle to know: an expired session makes `/api/admin/*` answer with a
**302 to a cross-origin login page**, not the JSON `403` the client expects, so
a stale admin tab's fetches fail opaquely rather than reporting "signed out".
Reloading the page fixes it. Worth handling in `client.ts` if `/admin` ever gets
used in earnest.

Both Access vars must be set together, and **require a rebuild**, not just a
redeploy (§1.3). They are vars and not secrets deliberately: a deploy would
overwrite a secret of the same name.

### 3.2 Worker secrets — `wrangler secret put`

Not in any file. Set once, persist across deploys, never printed.

| Name | Status | Meaning |
|---|---|---|
| `SESSION_SECRET` | ✅ set | Signs the SIWS session cookie. Unset in production ⇒ empty secret ⇒ **every session rejected**, so every authenticated write fails. Local dev falls back to a fixed dev-only string, so no `.env` edit is needed there. |
| `SOLANA_RPC_URL` | ✅ set | The endpoint the **server** verifies mints through. **Must answer DAS methods** (`getAsset`) — the public `api.*.solana.com` endpoints do not, and verification fails `NOT_FOUND` against them. A devnet Helius endpoint on an **ungated** key, distinct from the browser key. See below. |
| `PYTH_API_KEY` | ✅ set | Prices `GET /api/mint/quote`. Hermes went behind an API key in the **Pyth Core upgrade of 26 Aug 2026**; unset (or rejected) means Pyth is skipped and every quote is priced off the CoinGecko fallback. See below. |
| `COINGECKO_API_KEY` | optional | Demo-tier key for the fallback. CoinGecko answers unkeyed too, so this only lifts the anonymous per-IP rate limit. |

```bash
bunx wrangler secret put SESSION_SECRET
bunx wrangler secret put SOLANA_RPC_URL
bunx wrangler secret put PYTH_API_KEY
bunx wrangler secret put COINGECKO_API_KEY
```

#### The SOL price has two sources, and the primary one is now paid

`src/lib/mint/price.ts` asks Pyth first and CoinGecko second. The fallback is
not decoration — it exists because the primary source acquired a paywall
overnight and took minting with it.

On **26 August 2026** the Pyth Core upgrade put Hermes behind an API key.
`giftro.fun/api/mint/quote` began answering `503 MINT_UNAVAILABLE` — *"Could not
get a current SOL price"* — for every visitor, which blocks minting at step one
since nothing can be signed without a quote. Nothing in the deploy had changed;
the vendor had. Migration, per Pyth's own docs, is the base URL
`hermes.pyth.network` → `pyth.dourolabs.app/hermes` plus
`Authorization: Bearer $PYTH_API_KEY`. Routes and response shapes are unchanged.

Three things worth knowing before touching this:

- **The two sources have different staleness windows, deliberately.** Pyth gets
  60 seconds; CoinGecko gets 300. CoinGecko's demo tier serves from a ~60s cache
  and stamps `last_updated_at` from *that*, so readings routinely arrive 60–90
  seconds old. Under Pyth's window the fallback would reject nearly every
  response and never actually fire. Narrowing it "for consistency" silently
  removes the fallback.
- **The keys never reach the browser.** They live on `MintServerConfig`, and
  `publicMintConfig` builds the client's copy field by field rather than
  spreading, so a new server-only field cannot leak by being forgotten. An
  integration test asserts the quote body does not contain the Pyth key.
- **An unkeyed deployment still mints.** Price keys are the one part of the mint
  config that does *not* fail closed: no key means a degraded price, not a dead
  button. `mintConfigFromEnv` returns a config regardless.

Both failures are logged as `[mint] <source> price unavailable: <reason>` before
the 503. That line is the only difference between diagnosing this class of
outage in seconds and waiting for a user to screenshot a network tab — the 503
itself says only "no price", so a vendor turning on auth looks exactly like a
passing blip.

#### Two Helius keys, not one

The browser key and the server key must be **different keys**, and the reason is
not tidiness — one key cannot satisfy both.

Origin-gating a Helius key is what makes it safe to publish in `vars`, because
a browser always sends `Origin: https://giftro.fun`. But the Worker sends no
`Origin` at all: `rpc()` in `src/lib/mint/das.ts` sets only `content-type`.
A gated key therefore refuses the server. Measured against the live endpoint:

| Caller | `Origin` sent | DAS `getAssetsByOwner` |
|---|---|---|
| Browser on giftro.fun | `https://giftro.fun` | **200** |
| Any other site | `https://evil.example` | **401 Unauthorized** |
| The Worker | *(none)* | **401 Unauthorized** |

Note that `getHealth` returns 200 in all three cases — the gate only bites on
DAS methods, so a naive smoke test will report a gated key as healthy while
every mint verification fails. The symptom is a mint that succeeds on-chain and
comes back "Could not reach Solana to check the mint".

So: the **public** key is gated and disposable, the **secret** key is ungated
and never published. Reusing the gated key server-side, or spoofing an `Origin`
header in `das.ts` to get past the gate, both collapse that split — the gate
stops protecting anything the moment a published key is accepted server-side.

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

`DB` (D1), `SESSION` (KV), `MEDIA` (R2), `ASSETS` and `IMAGES` are wired in
`wrangler.jsonc` or injected by the adapter. `ASSETS` never appears in
`wrangler.jsonc`, so its type is declared by hand in `src/env.d.ts` — as are
`SESSION_SECRET` and `SOLANA_RPC_URL`, since `wrangler types` only sees what is
in `wrangler.jsonc`.

### 3.5 R2 uploads (`MEDIA`)

`wrangler.jsonc` binds the `giftro-assets` R2 bucket as `MEDIA`. Local dev and
the test suite need no account or setup: miniflare emulates R2 on disk under
`.wrangler/state`, exactly as it does D1. Before the first deploy, create the
bucket once:

```bash
bunx wrangler r2 bucket create giftro-assets
```

Then rebuild before deploying, per §1.3 — `wrangler.jsonc` is compiled into
`dist/server/wrangler.json` at build time.

Objects are served publicly by the Worker itself at `GET /media/<key>` rather
than through an R2 custom domain, so the app keeps one hostname
(`giftro.fun`), the same route works locally, and no dashboard setup is
required. Keys are content-addressed
(`profiles/<handle>/banner-<sha256>.<ext>`), which is what makes
`Cache-Control: public, max-age=31536000, immutable` honest: the bytes behind a
key can never change. A custom domain remains an option if media traffic ever
outgrows the Worker, but it would add a second hostname for no benefit today.

The binding is named `MEDIA`, not `ASSETS`, because `ASSETS` is already the
Workers Static Assets binding the adapter injects and its entrypoint fetches.
There are no R2 credentials in the repo: the binding is the credential, and
wrangler supplies it at deploy time.
### 3.6 Rotation plan

Nothing in this list rotates itself, and a deploy rotates nothing. The order is
always the same and is never reversed:

1. **Create** the replacement at the provider.
2. **Put it where the consumer reads it** — `wrangler.jsonc` for a var,
   `wrangler secret put` for a secret, `.env` for a build-time client var.
3. **Rebuild if it is a var** (`bun run build`), then deploy. Skipping this
   ships the old value while looking like it worked (§1.3).
4. **Verify** the feature that uses it.
5. **Only then revoke the old one.**

Revoking first takes the feature down. Every credential below is listed with
what a leak actually costs, so rotation can be proportional.

| Credential | Kind | Where it lives | How to replace it | If leaked |
|---|---|---|---|---|
| `SOLANA_PUBLIC_RPC_URL` (Helius) | Public by design | var, `wrangler.jsonc` | Helius dashboard → new key, **origin-gated to `https://giftro.fun`** → edit var → rebuild → deploy | Somebody spends your Helius quota. The gate stops other origins; rotation limits the window. |
| `SOLANA_RPC_URL` (Helius) | Secret | `wrangler secret put` | Helius dashboard → new **ungated** key → `wrangler secret put SOLANA_RPC_URL` → deploy | Somebody spends your quota and can watch DAS reads. It cannot sign anything: no keypair lives here. |
| `SESSION_SECRET` | Secret | `wrangler secret put` | Generate a fresh random value, `wrangler secret put SESSION_SECRET` | Anyone holding it can forge a session for any address. Rotating invalidates every existing session, which is the point. |
| `PYTH_API_KEY` | Secret | `wrangler secret put` | Pyth portal → `wrangler secret put PYTH_API_KEY` | Quota abuse. Minting still works: the CoinGecko fallback takes over. |
| `COINGECKO_API_KEY` | Optional secret | `wrangler secret put` | CoinGecko dashboard → same | Quota abuse only; the fallback is optional. |
| `PUBLIC_PRIVY_APP_ID` | Public, build-time | `.env` (gitignored) | Privy dashboard → new app id → `.env` → rebuild → deploy | It is inlined in the browser bundle anyway. A wrong one breaks wallet connect, so verification is the wallet button. |
| `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` | Public config | vars, `wrangler.jsonc` | Cloudflare Zero Trust dashboard → edit var → rebuild → deploy | Not secrets. Wrong values 403 the admin area (fail closed). Access signing keys rotate themselves through the JWKS cache. |
| `GIFTRO_TREASURY` | Public address | var, `wrangler.jsonc` | Change only as a product decision → rebuild → deploy | Donations go to the wrong wallet — unrecoverable. It is an address, not a credential. |
| Cloudflare API token / wrangler OAuth | Account credential | Not in the repo | Cloudflare dashboard | Full account control. Rotate there; nothing here can. |

#### The committed Helius key

`SOLANA_PUBLIC_RPC_URL` carries a real Helius key in `wrangler.jsonc`, which is
committed. That is deliberate: it is the key browsers use, so it is public no
matter what, and the origin gate — not secrecy — is what protects it. It is
still worth rotating on a schedule or on signs of abuse:

1. Create a new devnet (or mainnet, after the flip) key in Helius.
2. Restrict it to `https://giftro.fun`. An ungated replacement is a downgrade
   even though nothing else about the deploy changes.
3. Update `SOLANA_PUBLIC_RPC_URL` in `wrangler.jsonc` and any local `.dev.vars`.
4. `bun run build && bunx wrangler deploy`.
5. Verify from a browser on `giftro.fun` that a DAS call succeeds, and from
   another origin that it gets `401`. Note `getHealth` answers `200` either way,
   so it proves nothing (§3.1, "Two Helius keys, not one").
6. Delete the old key in Helius.

Rotating `SESSION_SECRET` is the one with an intentional blast radius: every
signed-in browser is signed out, because every cookie's MAC stops verifying.
That is correct on suspicion of compromise, and unnecessary otherwise.

---

## 4. Planned: render the OG card natively in Rust

**Decision: spike it first.** Build the card end to end in a Rust Worker, put
its output next to today's PNG, and replace `/api/og/:handle.png` only if the
result is visually satisfactory. If it is not, nothing has been committed to
and `workers-og` stays exactly as it is.

An earlier version of this section planned something narrower — move only
resvg, keep satori in the Astro Worker, hand SVG across a service binding. That
is recorded below under "Why not just move resvg", because the reasoning for
dropping it is the reasoning for the shape of the spike.

### Why

`resvg.wasm` is **1341 KiB — roughly 45% of the entire Worker script**, and by
a wide margin the largest thing in it. It arrives via `workers-og`, which
bundles satori and resvg together with vendored pre-compiled WASM.

It is not dead weight — `/api/og/:handle.png` genuinely needs it — but it is
carried by *every* request the Worker serves, including every sheet render and
every API call, when only one route uses it.

Size is not the only reason, and probably not the main one. The card lives
inside satori's CSS subset, and `ogCard.ts:56-59` already documents a design
compromise forced by it: clip-path polygons are unsupported, so the decorative
triangles render as squares. Painting directly removes that whole class of
constraint.

The current headroom (1067 of 3072 KiB gzip) means **none of this is urgent**,
and §5 removes the other reason it might have become urgent: the vendored WASM
was confirmed to execute on the edge, so this is not a rescue from a broken
path.

### What satori actually does, and why that matters here

Satori is a layout engine and SVG renderer that speaks a subset of HTML and
CSS: element tree with `style` objects in, SVG string out. It exists because
the obvious way to make a share image — headless Chrome — is a ~150 MB binary,
impossible inside a Worker's 3 MiB script and 24 ms cold start.

Given the tree `ogCard()` builds it: parses the styles, runs flexbox through
**yoga** (the only WASM in this half, 88 KiB), shapes and line-breaks text
against the TTF bytes `og.ts` loads from `env.ASSETS`, and emits SVG. **resvg**
— the separate 1341 KiB WASM — then rasterises that SVG to PNG. Satori itself
never produces a pixel.

Two consequences drive everything below:

- **Satori is where the fonts are consumed**, not resvg. Any boundary drawn
  between them has to carry font bytes or outlined glyphs across it.
- **Satori is JavaScript** — ~196 KiB of it. Only yoga is WASM. There is no
  Rust satori to link against, so "port satori" means rebuilding its core.

### Why not just move resvg

The narrow split — satori stays, resvg moves, SVG crosses a service binding —
looked cheaper and is not:

- The SVG crossing the boundary references fonts **by name**. A Worker has no
  system font directory, so the Rust side needs the four TTFs embedded, or
  shipped per request, or satori has to emit outlined paths instead of `<text>`.
  Solvable, but it is an unknown that has to be spiked before anything else.
- `workers-og` exports only `ImageResponse` — no SVG-only entry point — so the
  Astro side has to drop to raw `satori` and build the `Response` itself
  anyway. Most of the rewrite happens regardless.
- It removes 1341 KiB where moving the whole pipeline removes ~1624 KiB.
- If everything is Rust, **SVG in the middle is pure overhead** — serialising a
  layout to XML to immediately parse it back. `usvg`, the SVG parser, is a
  large slice of what makes `resvg.wasm` 1341 KiB, and going straight to the
  rasteriser deletes it.

The one thing that reasoning got right and the spike keeps: the *derivation*
half must not move. See "The seam", below.

### Stack

```
workers-rs   Worker glue — request, response, bindings
taffy        Flexbox layout                    (replaces yoga.wasm)
cosmic-text  Text shaping + line breaking      (replaces opentype.js + linebreak)
tiny-skia    Painting: rects, gradients, glyph runs, paths
png          Encode                            (tiny-skia's Pixmap::encode_png)
```

All pure Rust, all build for `wasm32-unknown-unknown`. `tiny-skia` is resvg's
own rasteriser, so the pixel backend is the same code that produces today's
image — it is the layers *above* it that are being replaced.

`cosmic-text` pulls `fontdb`, which wants a filesystem; fonts must be loaded
from memory. If it proves awkward under `wasm32-unknown-unknown`, the lighter
pairing is `rustybuzz` + `swash`.

**No SVG anywhere in this pipeline.** Neither satori nor usvg nor resvg's
parser survives it.

### Pipeline

```
Astro Worker                                  │  Rust Worker (og-render)
                                              │
GET /api/og/<handle>.png                      │
  findProfileByHandle + listQuestsByProfileId │
  ETag "og-<handle>-<rev>", 304 short-circuit │
  view.ts derivations → XP, level, pinned,    │
    avatar seed, month labels                 │
  flat JSON payload  ────service binding────▶ │  deserialize
                                              │  taffy: build tree, compute layout
                                              │  cosmic-text: shape runs
                                              │  tiny-skia: paint into a Pixmap
                                              │  Pixmap::encode_png()
  Response(png, ETag, Cache-Control)  ◀────── │  image/png bytes
```

The finishing three lines on the Rust side are the whole "how does it become a
PNG" question:

```rust
let pixmap: Pixmap = /* painted */;
let png: Vec<u8> = pixmap.encode_png()?;
Response::from_bytes(png)?.with_headers(/* image/png */)
```

`tiny-skia::Pixmap` is a premultiplied-RGBA buffer with PNG encoding built in.
No intermediate format, no second WASM module.

### The seam

The split is **derivation stays, presentation moves**, and it is not "move the
OG route":

- *Derivation* — XP, level, pinned comms, avatar seed, month labels. That is
  `src/lib/sheet/view.ts`, it is **shared with the sheet**, and it stays in
  TypeScript. The Astro Worker computes it and puts the results in the payload.
- *Presentation* — boxes, colours, type scale, the glyph-art wash. That is
  `ogCard.ts` (256 lines) plus `art.ts` (71 lines), and that is what is rebuilt
  in Rust.

So the Rust worker never learns what a level *is*; it renders a payload. What
still duplicates is the visual language — `INK`, `AQUA`, the font stack,
spacing — so a palette change means editing two places. That is the permanent
tax of this change, and it is deliberately the smaller of the two available
taxes: the alternative is the card drifting from the sheet it advertises.

### Wiring

A **service binding**, not a public HTTP endpoint — worker-to-worker, no public
URL to abuse as a free rasteriser, no extra latency hop through the edge.
`src/lib/api/og.ts` is already the only module that touches `workers-og`, so
the Astro-side change is contained to that file plus the binding.

Fonts move with the renderer, since it is now the only thing that reads them.
Either as the Rust worker's own static assets or `include_bytes!` — note that
today's four TTFs total ~708 KiB and are loaded from `env.ASSETS` at runtime,
so they cost nothing against the script limit. Embedding them changes that;
subset them if so (JetBrains Mono is ~274 KiB per weight).

### The experiment

Success is **a PNG a reasonable person would not notice had changed**, at a
size that justifies the move. Run it as a throwaway before touching
`src/lib/api/og.ts`.

1. Stand up a `workers-rs` worker that takes the payload JSON and returns PNG.
   → verify: `wrangler dev`, curl a fixture payload, get a valid 1200×630 PNG.
2. Rebuild the card: `taffy` tree mirroring `ogCard.ts`, `cosmic-text` runs,
   `tiny-skia` paint. → verify: it renders without panicking on the fixtures in
   `/preview`.
3. Put the two images side by side for a spread of real profiles — long display
   name, empty bio, no quests, max quests, non-ASCII characters, an org.
   → verify: **visual judgement, not pixel equality.** Pixel equality is not
   the goal and will not happen; different shapers, different hinting.
4. Measure the built WASM. → verify: meaningfully under 1341 KiB with fonts
   accounted for honestly.

**Decision point.** Satisfactory on 3 and 4 → proceed. Not satisfactory →
record why here and stop; `workers-og` keeps working and nothing is owed.

### If it proceeds

5. Rewrite `handleGetOgImage` to build the payload and call the binding,
   keeping the `rev` ETag and 304 path exactly where they are.
   → verify: existing OG tests pass, `bun run check` clean.
6. Delete `workers-og`, and with it the `optimizeDeps.exclude` line.
   → verify: build succeeds, bundle drops ~1624 KiB uncompressed.
7. **Deploy the Rust worker first**, then Astro. A service binding to a missing
   worker fails the Astro deploy; a newer rasteriser serving an older Astro
   build just works. Version skew is benign in one direction only.
   → verify: `/api/og/<handle>.png` on production returns the expected card.

Committing fully — no `workers-og` fallback path. Keeping one keeps the entire
1624 KiB and so keeps none of the benefit.

### Expected effect

Astro Worker drops ~1624 KiB uncompressed (resvg 1341 + satori ~196 + yoga 88).
The Rust worker is a separate script with its own limit, and a
taffy/cosmic-text/tiny-skia build should land well under what it replaces —
though it is adding a layout engine and a text shaper that currently live in
JS, so this is a real reduction rather than a clean 1624 KiB win.

Secondary: the card stops living inside satori's CSS subset. The triangles at
`ogCard.ts:56-59` become drawable, along with everything else that got shaped
around what satori would accept.

### Considered and rejected

- **Yew.** A frontend framework — compiles to WASM that drives the DOM in a
  browser. No DOM in a Worker, and no rasteriser anywhere in it. Yew delegates
  layout and paint to the browser, which is exactly the part that is missing.
- **`image` / imperative `tiny-skia` alone.** Smallest binary, but no layout —
  every coordinate by hand, and one long display name runs off the card. This
  is the canvas problem satori exists to solve.
- **SVG templating (`minijinja` → `usvg` → `resvg`).** Reads the most
  declaratively and delivers no more than the above: SVG `<text>` does not
  wrap and SVG has no flexbox, so layout is still manual, plus an XML parser.
- **Typst / `egui` + software rendering.** Real Rust rendering stacks, far more
  than a 1200×630 card justifies.
- **A second *JavaScript* worker running `workers-og` unchanged.** Removes the
  same ~1624 KiB for about a day's work and no rendering risk. Rejected only
  because it keeps the card inside satori's subset; it remains the correct
  fallback if the spike disappoints and the size becomes pressing.
- **Client-side rendering into R2** — generate the card in the owner's browser
  at save time, store the file, point `og:image` at it. Crawlers do not run JS,
  so this cannot serve the request; it can only pre-generate. Viable, and
  `profile.og_url` exists for exactly this, but it trades a bundle-size problem
  for staleness (any non-browser write bumps `rev` without regenerating),
  a third implementation of the card, and user-supplied bytes served under the
  domain as an unfurl. Revisit **with** GIF export, which needs R2 and an
  upload path regardless — not instead of this.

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
| `/admin` | **302** to the team login — Access fronting it, as designed. Was 403 while the vars were empty, which was the same gate failing closed. |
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

## 6. Mainnet launch checklist

> **Status: not done.** This is the list to work through, not a record that it
> was. `SOLANA_CLUSTER` is `devnet` today, and every box below is unchecked
> until somebody checks it in a commit that says so.

- [ ] **Decide the treasury address** and confirm somebody controls its
      keypair. Set `GIFTRO_TREASURY` to it. It must not be the System Program
      (`111…111`).
- [ ] **Re-issue BOTH Helius keys for mainnet-beta.** They are two keys, not
      one:
      - `SOLANA_PUBLIC_RPC_URL` — the browser key, **origin-gated to
        `https://giftro.fun`** in the Helius dashboard, set as a var.
      - `SOLANA_RPC_URL` — the server key, **ungated** (the Worker sends no
        `Origin`), set with `wrangler secret put`.
      Reusing one key for both fails in one direction or the other; the
      measured matrix is in §3.1.
- [ ] **Confirm the server key answers DAS**, not just `getHealth`:
      `getAsset` must work. The public `api.*.solana.com` endpoints do not
      answer DAS, and `getHealth` returns 200 through the origin gate either
      way, so it is not a smoke test.
- [ ] **Confirm `GIFTRO_COLLECTION` is empty.** It must stay that way; a value
      rejects every honest mint.
- [ ] **Confirm the SOL price sources**: `PYTH_API_KEY` set and accepted, with
      `COINGECKO_API_KEY` as the fallback.
- [ ] **Flip `SOLANA_CLUSTER` to `mainnet-beta`** in `wrangler.jsonc`.
- [ ] **Rebuild, then redeploy** — `bun run build && bunx wrangler deploy`.
      A redeploy alone ships the old config (§1.3).
- [ ] **Verify a quote**: `GET /api/mint/quote` returns 200, a plausible
      `solUsd` from Pyth (not the fallback), priced tiers, the mainnet treasury,
      and the mainnet cluster in the public config.
- [ ] **Verify one mint end to end** with a real wallet and the smallest
      donation: quote → sign → confirm → `POST /api/mint/:handle` → 201.
- [ ] **Verify DAS agrees** with the recorded asset: owned by the session
      wallet, frozen (`PermanentFreezeDelegate`, authority `None`), not burned,
      and `/api/metadata/:id.json` resolves to the recorded mint.
- [ ] **Verify the sheet and the OG card** for the minted profile, and that
      `/<handle>` still renders.
- [ ] **Re-check auth on the real hostname**: `/app` sign-in sets a host-only
      cookie, `/admin` reaches Access, and `/api/admin/*` is refused without it.
- [ ] **Take a D1 export before touching the production database** (§8), and
      know the rollback: flip the cluster back, rebuild, redeploy. An on-chain
      mint cannot be rolled back, which is why the mint verification comes
      after the quote and before announcing anything.

---

## 7. Open items

1. ~~**Verify `/api/og/:handle.png` on the edge**~~ — done, 200 `image/png`. §5.
2. ~~**Configure Cloudflare Access**~~ — done. `/admin` and `/api/admin/*` both
   302 to the team login, with the `aud` in the redirect matching `ACCESS_AUD`.
   Note the wrangler OAuth token has **no Zero Trust scope**, so changes to the
   application itself have to be made in the dashboard, not from the CLI.
3. ~~**Set `SOLANA_PUBLIC_RPC_URL`**~~ — done, origin-gated Helius devnet. §3.1.
   ~~**Re-issue `SOLANA_RPC_URL` as a separate ungated key**~~ — done, and the
   gated key it used to hold is no longer trusted server-side. Both keys are
   devnet; **re-issue both** when `SOLANA_CLUSTER` flips to `mainnet-beta`.
4. ~~**Gate `/<handle>/edit`** as a page~~ — done, `isSignedInNonOwner`. See §2.
5. ~~**Fix the stale auth paragraph in `CLAUDE.md`**~~ — done.
6. **`SOLANA_CLUSTER` is `devnet`** — flip it, rebuild, redeploy once minting is
   verified end to end.
7. **Spike the Rust OG renderer** (§4) — build the card in `taffy` +
   `cosmic-text` + `tiny-skia`, compare the output against today's PNG, and
   replace `/api/og/:handle.png` only if it looks right. Not urgent; headroom
   is 1067 of 3072 KiB.

---

## 8. Backups before a remote migration

D1 has no rollback. `wrangler d1 migrations apply --remote` rewrites the
production database in place, and a migration that drops or reshapes a column
is not undone by deleting its row from `d1_migrations`. So
`bun run db:migrate:remote` refuses to run unless `backups/` holds a non-empty
`.sql` export less than 24 hours old.

```bash
bun scripts/db-backup.mjs      # export the remote database into backups/
bun run db:migrate:remote      # checks the export, then applies migrations
```

- `bun scripts/db-backup.mjs --check` checks without exporting or migrating.
- Exports are named `giftro-<timestamp>.sql` and `backups/` is **gitignored**:
  an export is production data and must never be committed or pasted around.
- Both commands need the same authenticated wrangler session a deploy uses.
- The 24-hour window is `MAX_BACKUP_AGE_MS` in `scripts/db-backup.mjs`. It is a
  guard against migrating from a stale snapshot, not a retention policy — keep
  the older exports too.
- To restore:
  `bunx wrangler d1 execute giftro --remote --file backups/<file>.sql` (drop
  `--remote` for the local database), then re-apply migrations. A restore
  overwrites rows and is a manual operation: the last resort, not the first
  response to a bad migration.

`scripts/backup-d1.mjs` (§10) is the FTS5-aware exporter. Its output satisfies the same freshness check, so either script can produce the file this gate looks for.

## 9. Monitoring and uptime

**Status: partial.** The repo now carries an external probe; it does not carry
paging, error tracking or a status page.

`.github/workflows/uptime.yml` runs every 15 minutes (and on demand) from
GitHub's runners and probes the deployed surfaces:

| Surface | Expected | A failure means |
|---|---|---|
| `/` | 200 | the site is not serving |
| `/api/search?q=giftro` | 200 | D1 or the API is down |
| `/api/auth/session` | **401** | 401 is the healthy answer: the API is up and the gate works |
| `/api/mint/quote` | 200 | minting is unavailable (price feed or config) |

A failed scheduled run shows up in GitHub's normal workflow notifications for
the repository. That is the alerting: there is no pager, no on-call rotation
and no status page. Two other limits are worth knowing: scheduled workflows
only run from the default branch, and GitHub can delay a schedule under load,
so 15 minutes is intent rather than a guarantee.

What is **not** configured here:

- **Workers observability.** `wrangler.jsonc` enables it (Workers Logs, full
  sampling, invocation logs) -- see §12.2. `wrangler tail` works with or
  without it. Alerting on those metrics is a Cloudflare Notifications setting
  in the dashboard, not something a file in this repo can provision.
- **An external monitor with paging** (Cloudflare Health Checks, or any
  hosted uptime service) pointed at `/` and `/api/search`, with a real alert
  destination. Whoever provisions it should also add the check id to this
  document.
- **A status page** (F-113, X-170).

## 10. Backup and restore

Take a backup before any remote migration or manual write. The script is
`scripts/backup-d1.mjs`:

```bash
bun scripts/backup-d1.mjs                  # remote giftro -> backups/<timestamp>.sql
bun scripts/backup-d1.mjs --local          # this machine's miniflare D1
bun scripts/backup-d1.mjs --out /tmp/x.sql
bun scripts/backup-d1.mjs --full           # one plain wrangler export
```

It refuses to overwrite an existing file and prints the byte size and sha256,
so a restore can prove it got the same file.

**Why not just `wrangler d1 export`:** this database has FTS5 virtual tables
(`profile_fts`, `quest_fts`, …), and the exporter refuses to dump a database
containing them -- *"cannot export databases with Virtual Tables (fts5)"* --
even with `--no-data`. So the default asks D1 for its real tables, skips the
virtual ones and their shadow tables, and exports the rest data-only with
`--no-schema --table …` in one call. The schema is not lost: it lives in
`migrations/`, and the dump's header records the latest migration applied. The
header also clears any table a migration seeds (today `blog_post`), because a
restore applies migrations first and a plain INSERT would hit a UNIQUE
constraint. `--full` keeps the plain export for a database without virtual
tables.

**Restore.** Destructive; read the whole command before running it.

1. For a recent mistake, prefer Time Travel (remote only, 30 days):

   ```bash
   bunx wrangler d1 time-travel info giftro
   bunx wrangler d1 time-travel restore giftro --timestamp <unix-seconds>
   ```

   A restore is itself a write: note the bookmark it prints.

2. A full logical restore into a fresh or healthy database:

   ```bash
   bunx wrangler d1 migrations apply giftro --remote
   bunx wrangler d1 execute giftro --remote --file=backups/<file>.sql --yes
   # The FTS index is maintained by triggers on import; this proves it agrees:
   bunx wrangler d1 execute giftro --remote \
     --command "INSERT INTO profile_fts(profile_fts) VALUES('integrity-check')"
   ```

3. Verify before walking away: row counts against the source
   (`SELECT count(*) FROM profile`), a known handle resolves, and the site
   renders it. A backup that has never been restored is a hope.

The same commands take `--local` for the dev database. Keep backups off the
machine that holds the only copy of the database.

## 11. Streaming SSR for the sheet: evaluated, not enabled

X-104 asked whether the sheet should stream. Measured on the local dev server
(warm, local D1): `/<handle>` is **17.5 ms to first byte and 17.6 ms total**
for a 213 KB sheet, and the 304 path is 10.8 ms with no body. TTFB is already
the whole document, so nothing is streaming today and there is very little to
win by making it.

The page awaits three stages before it can render: profile + quests (one D1
batch), the Aura sources (one parallel round), then similar profiles. The
above-the-fold sheet needs the first two — level, meter and breakdown are in
the header — and the ETag needs the quests before any header can be sent. So
streaming could only defer the similar-profiles rail and the history chart.
Astro's server islands would do exactly that, but each deferred island is
another request, another hydration and another render on a page whose whole
job is a fast first paint, to save a couple of milliseconds of D1. A streamed
response also gives up the ability to turn a late failure into a 500 page.

Decision: **not enabled**. Revisit if a section acquires a genuinely slow
source (an external API, a large render) rather than a local query.

---

## 12. Operations

The road to "it stays up" (X-155 … X-172). Each item is marked with what the
repo can own and what only an account or dashboard can:

| ID    | Item                                    | Status                                                                       |
| ----- | --------------------------------------- | ---------------------------------------------------------------------------- |
| X-115 | Error tracking                          | **partial** -- Workers Logs on; no Sentry-style grouping or alerts           |
| X-155 | Staging environment and preview deploys | **partial** -- procedure only; no staging Worker exists                      |
| X-158 | Workers analytics dashboard             | **partial** -- metrics available; dashboard is account state                 |
| X-159 | Log drain                               | **partial** -- logs persisted; no Logpush job or destination                 |
| X-160 | Cron/queues for Aura cycles and digests | **partial** -- no Worker cron possible; retention sweep automated via GitHub |
| X-161 | Email provider binding                  | **partial** -- outbox exists; no provider or sender                          |
| X-163 | KV session cleanup                      | **done** -- TTL policy plus `bun run kv:audit`                               |
| X-167 | Cost alerts                             | **partial** -- checklists only; alerts live in each provider's dashboard     |
| X-168 | SLOs and error budgets                  | **done** -- [slo.md](./slo.md)                                               |
| X-169 | Incident runbook                        | **done** -- [incident-response.md](./incident-response.md)                   |
| X-171 | Disaster-recovery drill                 | **done** -- [dr.md](./dr.md) plus `bun run dr:drill`                         |
| X-172 | Dependency and secret inventory         | **done** -- [inventory.md](./inventory.md) plus `bun run inventory:check`    |

A "partial" is not a deadline: it is the half that needs a person in a
dashboard. Nothing below pretends the other half is live.

### 12.1 Staging environment and preview deploys (X-155)

There is **no staging environment**. `wrangler.jsonc` describes one Worker
(`giftro`) with production bindings, and `astro.config.mjs` uses the default
config path.

Two things make "just deploy a preview" unsafe here:

- A version preview (`bunx wrangler versions upload`) runs against the **same
  bindings** as production -- the same D1, KV and R2. It is a code preview, not
  a data sandbox, so a form submitted on one writes to production.
- The Worker owns the `giftro.fun` route. A staging deploy must not claim it.

The staging shape, once somebody creates the resources:

```bash
# 1. A second set of resources, in the same account.
bunx wrangler d1 create giftro-staging
bunx wrangler kv namespace create giftro-staging-session
bunx wrangler r2 bucket create giftro-staging-assets

# 2. A wrangler.staging.jsonc: copy wrangler.jsonc, then change
#    - "name": "giftro-staging"
#    - drop "routes" (workers.dev only; no custom domain)
#    - the three ids above
#    - ACCESS_TEAM_DOMAIN / ACCESS_AUD: a *separate* Access application,
#      or leave them empty -- the admin gate fails closed, which is fine on staging
#    - SESSION_SECRET and SOLANA_RPC_URL are secrets: `wrangler secret put --env staging`

# 3. Point the adapter at it. This is the one-line change astro.config.mjs needs:
#      adapter: cloudflare({ configPath: process.env.WRANGLER_CONFIG })
WRANGLER_CONFIG=wrangler.staging.jsonc bun run build
bunx wrangler deploy --config dist/server/wrangler.json

# 4. Migrate staging only.
bunx wrangler d1 migrations apply giftro-staging --remote

# 5. A code preview against staging, never against production data:
bunx wrangler versions upload --config dist/server/wrangler.json --preview-alias staging
```

`preview_urls` should be set explicitly (`true` for staging, `false` for
production) rather than left to a wrangler default. Remember §1.3: editing any
wrangler config needs a rebuild before deploying.

**Remains**: create the staging account resources, the staging Access app (or
not), and the `configPath` line. Then add the staging URL here.

### 12.2 Error tracking (X-115)

What exists, in `wrangler.jsonc`:

```jsonc
"observability": {
  "enabled": true,
  "head_sampling_rate": 1,
  "logs": { "enabled": true, "head_sampling_rate": 1, "invocation_logs": true, "persist": true }
}
```

That gives persisted Workers Logs (queryable in the dashboard, §1.3 applies on
deploy) and one invocation line per request -- method, path, status, timing --
never a body. Exceptions from the Worker land there with their `console.error`
context, e.g. `[api] unhandled error on /api/...`.

Today an operator finds errors with:

```bash
bunx wrangler tail giftro --status error --format pretty
bunx wrangler tail giftro --search "[mint]" --format pretty
```

What is **not** there: grouping, deduplication, release tracking and alerting.
That is either a Sentry-style account (create a project, `wrangler secret put
SENTRY_DSN`, wire the SDK into the Worker entrypoint -- a code change this slice
does not own) or Cloudflare Notifications in the dashboard. Neither is
provisioned.

**Remains**: choose a provider, create the account/project, add the DSN as a
secret, and wire it. Until then, use `wrangler tail` and the dashboard Logs tab.

### 12.3 Workers analytics dashboard (X-158)

The dashboard is account state; nothing in the repo can create it. What exists
is the data it reads (observability above) and the definition of what to watch
([slo.md](./slo.md)).

Where: Cloudflare dashboard → Workers & Pages → `giftro` → Metrics (requests,
errors, CPU time, duration percentiles) and Logs. D1, KV and R2 have their own
tabs under Storage & Databases.

Suggested saved view, once somebody makes one: 5xx rate, p95 duration,
requests/sec, and D1 rows read -- the four numbers that map to the SLOs.

**Remains**: create/save the dashboard view in the dashboard. Record its link
here.

### 12.4 Log drain (X-159)

Logs are persisted in Cloudflare but shipped nowhere. To drain them:

1. Create a destination (R2 bucket, S3, Datadog, Splunk, ...) -- an account and
   credentials outside this repo.
2. Create a Logpush job for the dataset `workers_trace_events`, either in the
   dashboard (Analytics & Logs → Logs → Add Logpush job) or with the API:
   `POST https://api.cloudflare.com/client/v4/accounts/<account>/logpush/jobs`
   with `dataset: "workers_trace_events"` and a verified `destination_conf`.
3. Add `"logpush": true` to `wrangler.jsonc` in the **same change** and
   rebuild/deploy. Without it, the script is not picked up by the job; with it
   and no job, nothing happens.

The `destination_conf` for object storage embeds access keys -- it is a secret,
not something to commit. Logpush bills per delivered request on the paid plan,
so decide retention before turning it on (see §12.8).

**Remains**: destination account, Logpush job, and the `logpush` config line.

### 12.5 Cron and queues for Aura cycles and digests (X-160)

**No cron trigger is configured, deliberately.** The Astro Cloudflare adapter's
entrypoint exports only `{ fetch }`
(`node_modules/@astrojs/cloudflare/dist/entrypoints/server.js`), so a
`triggers.crons` entry in `wrangler.jsonc` would invoke a `scheduled` handler
that does not exist. Adding it would deploy a trigger that does nothing useful
at best, and errors at worst.

What each piece actually is:

- **Aura vouch cycles.** Opening a cycle and resolving it mint and vest VOTEs
  (`src/lib/aura/vouch.ts`). That is a human decision made through
  `/api/admin/vouch/cycles` and `.../:id/resolve`. It must not be automated.
- **Digests.** Email is not bound (§12.6), and a cron that mails people is
  exactly what must not be added unattended.
- **Queues.** Webhook deliveries drain inline after the write
  (`drainWebhookOutbox`); there is no queue consumer to schedule.
- **Retention sweep.** This one is safe: idempotent deletes of rows past a
  documented period, bounded by `RETENTION_DAYS`, and it never emails or
  charges. `.github/workflows/ops-retention.yml` calls the Access-gated
  `POST /api/admin/retention` monthly when the service token exists.

If a real Worker cron is wanted later, it needs an entrypoint that exports
`scheduled` (a custom Worker entry wrapping the adapter, or adapter support)
before `triggers.crons` goes into `wrangler.jsonc`.

**Remains**: an Access service token and its policy. Concretely: create a
service token under Zero Trust → Access → Service Auth, add a Service Auth
policy to the admin Access application (the token reaches nothing otherwise),
then

```bash
gh secret set ACCESS_CLIENT_ID
gh secret set ACCESS_CLIENT_SECRET
gh variable set ADMIN_BASE_URL --body https://giftro.fun   # optional
```

Aura cycles and digests stay manual by design.

### 12.6 Email provider binding (X-161)

Mail is sent only when a provider is explicitly configured. The seam is
`src/lib/notification/sender.ts`; the delivery pass is the Access-gated
`POST /api/admin/mail/drain`, and `GET /api/admin/mail` returns counts only.
Both outboxes (`notification_outbox` from 0013, `newsletter_outbox` from 0033)
are drained oldest first, the address is joined at send time (never stored in
the queue), failures back off exponentially, and a row becomes FAILED after
five attempts. With nothing configured there is **no sender**: the drain
reports `sender: null`, sends nothing and leaves every row PENDING.

Configuration, all optional until mail is wanted:

| Name | Kind | Meaning |
|---|---|---|
| `EMAIL_PROVIDER` | var | `cloudflare`, `resend` (alias `https`) or `console` (local dev only) |
| `EMAIL_FROM` | var | Envelope sender, e.g. `Giftro <hello@giftro.fun>` |
| `EMAIL` | binding | Cloudflare Email Routing's `send_email` binding |
| `RESEND_API_KEY` | secret | Key for the HTTPS adapter (any provider with Resend's request shape works if `endpoint` is changed in code) |

**Cloudflare Email Routing** sends through a Worker binding. Add to
`wrangler.jsonc`:

```jsonc
"send_email": [{ "name": "EMAIL" }]
```

and set `EMAIL_PROVIDER=cloudflare`. The adapter calls exactly:

```ts
await env.EMAIL.send({ from: EMAIL_FROM, to, subject, text })
```

Email Routing only delivers to destinations verified on the account, so this is
right for an operator inbox unless the zone has verified the addresses it mails.

**An HTTPS provider** (Resend today) needs no binding, just a key:

```bash
bunx wrangler secret put RESEND_API_KEY
```

Set `EMAIL_PROVIDER=resend` and `EMAIL_FROM`, and verify the sending domain with
the provider -- an unverified `from` is refused by them, not by us. The adapter
POSTs `{ from, to: [to], subject, text }` to `https://api.resend.com/emails`
with a bearer token and treats a non-2xx as a retryable failure (the status is
kept; the response body, which can echo the recipient, is not).

For local development `EMAIL_PROVIDER=console` in `.dev.vars` selects a sender
that logs the subject and a masked address and delivers nothing. It is refused
in a production build, and it never logs a body -- recovery links and
unsubscribe tokens live there.

After changing `wrangler.jsonc` or the vars, rebuild before deploying: the
adapter compiles that file into `dist/server/wrangler.json` (§1.3).

**Remains**: a provider account, the binding or secret above, and a verified
sending domain. Do not add the binding alone and call the feature done -- a
sender with no verified recipient or key still sends nothing.

### 12.7 KV session cleanup (X-163)

The `SESSION` namespace holds four families of keys, all written with
`expirationTtl`:

| Prefix                         | Written by                       | TTL                             |
| ------------------------------ | -------------------------------- | ------------------------------- |
| `rate-limit…`                  | `src/lib/security/rateLimit.ts`  | the window, min 60 s            |
| `auth-session-revoked:`        | `src/lib/auth/session.ts`        | `SESSION_TTL_SECONDS` (30 days) |
| `auth-session-revoked-before:` | same                             | 30 days                         |
| `auth-sessions:<address>`      | same (max 10 entries per wallet) | 30 days                         |
| Astro session ids              | the adapter's KV session driver  | session lifetime                |

So the cleanup policy **is the TTL**, and KV applies it. The only failure mode
is a key written without one, which would never expire. Audit for it:

```bash
bun run kv:audit                 # production (needs wrangler auth)
bun run kv:audit -- --local      # this machine
bun run kv:audit -- --check      # exit 1 if anything lacks an expiration
bun run kv:audit -- --prefix rate-limit
```

The script deletes nothing on purpose: a revocation key without a TTL is still
a valid revocation, and deleting it would silently un-revoke a session. It
prints the exact `wrangler kv key delete` command for each suspicious key so a
person can decide -- except for `rate-limit` keys, whose names embed a client
IP and are therefore redacted (delete those from the KV dashboard).

**Remains**: run `bun run kv:audit` once against production and paste the
result below.

```
(last production audit: not run yet)
```

### 12.8 Cost alerts (X-167)

None of these can be set from the repo; each is a dashboard setting. The
inventory of services is [inventory.md](./inventory.md).

| Service                  | Where the alert lives                                        | Suggested threshold                    | What it protects                                                 |
| ------------------------ | ------------------------------------------------------------ | -------------------------------------- | ---------------------------------------------------------------- |
| Cloudflare Workers/D1/R2 | Dashboard → Notifications → Billing; Workers & Pages → Usage | 50% / 80% / 100% of the monthly budget | The Workers Paid plan, D1 reads, R2 storage, Logpush per-request |
| Helius                   | Dashboard plan page / billing alerts                         | 80% of the plan's credits              | Both RPC keys (browser and server)                               |
| Pyth                     | Pyth portal usage                                            | 80%                                    | `PYTH_API_KEY` quota                                             |
| CoinGecko                | CoinGecko dashboard                                          | 80%                                    | The fallback's rate limit                                        |
| Privy                    | Privy dashboard billing                                      | 80%                                    | Wallet connect                                                   |
| GitHub Actions           | Billing & plans → spending limits                            | A hard limit, not an alert             | Private-repo minutes                                             |
| Solana                   | Not a bill: users pay fees; the treasury receives            | n/a                                    | Rent/fees are the user's wallet                                  |

A billing alert with no destination is decoration: set the email/webhook at the
same time. The one hard cap worth setting is GitHub's spending limit, because
Actions minutes are the only cost that can run up from a mistake in this repo.

**Remains**: set each alert in its dashboard and note the destination here.

### 12.9 The documents this section points at

- [slo.md](./slo.md) -- SLIs, targets, error budgets, burn-rate thresholds.
- [incident-response.md](./incident-response.md) -- severities, first 15
  minutes, symptom index, postmortem template.
- [dr.md](./dr.md) -- what is recoverable, RPO/RTO, and the quarterly drill.
- [inventory.md](./inventory.md) -- packages, bindings and every credential by
  name and location (never value).
