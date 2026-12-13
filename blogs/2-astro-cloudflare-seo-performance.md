---
title: How We Built a Profile Sheet That Runs on the Edge—and Actually Gets Indexed
description: Why Astro's per-route rendering strategy and Cloudflare's colocated D1 made it possible to be fast, indexable, and correctly unfurled on Discord and X all at once.
date: 2026-08-25
author: Niraj Kamdar
tags: [astro, cloudflare, seo, performance]
---

# How We Built a Profile Sheet That Runs on the Edge—and Actually Gets Indexed

When we started Giftro v2, we needed profile pages (`giftro.fun/<handle>`) that did three seemingly contradictory things: render fast at the edge, rank in search, and unfurl correctly on Discord and X. We could have picked Next.js, Remix, or a full SSR framework. Instead, we picked **Astro 7 on Cloudflare**—a stack that forces you to think harder about rendering strategy per-page instead of picking one framework mode for the whole app.

This post is about *why* that bet worked, and *how* the architecture keeps pages fast when they're built to be shared.

## The Core Insight: One App, Three Rendering Strategies

Most frameworks make you pick. Is your app static? Hybrid? SSR? You set it once, you live with it everywhere.

Astro flips that: **`output` defaults to `'static'`, and individual routes opt into the Worker** with `export const prerender = false`. So while the landing page (`/`) ships as static HTML, the signed-in surface (`/app`) and the public profile sheet (`/<handle>`) render per-request in a real server runtime.

This sounds small. It's not. It means:

- `/` and `/new` are *zeroed out* from Cloudflare's build step and deployed as plain HTML. They're instant.
- `/app` and `/<handle>` have access to `env.DB` and bindings at request time, so they can fetch fresh data.
- Each page picks its own cache strategy.

The config is literally this:

```javascript
// astro.config.mjs
// `output` stays 'static' (the default) — it's never set explicitly.
// Routes that need the Worker opt in per-file with `export const prerender = false`.
export default defineConfig({
  site: 'https://giftro.fun',
  adapter: cloudflare(),
  integrations: [react()],
})
```

Astro 7 *removed* the `output: 'hybrid'` mode that Astro 4 and 5 had, which forced projects to be more explicit. That's the kind of constraint that makes you think.

## Why Cloudflare: The Adapter Is the Whole Deploy

Here's what sealed it for us: the Astro Cloudflare adapter makes the **Astro build itself the Worker**. There is no separate wrangler entrypoint to maintain, no dual build step.

When you run `bun run build`, the adapter:
1. Bundles your SSR routes into a Worker
2. Compiles `wrangler.jsonc` into `dist/server/wrangler.json`
3. Leaves everything ready to ship

Then `bunx wrangler deploy` points at that compiled config and pushes it live—globally, on the edge, in about 10 seconds.

The catch—and this is a sharp, real-world lesson—**the build compiles your config, and the config is baked into that compile**. If you edit `wrangler.jsonc` and deploy without rebuilding, you ship the old configuration silently. No error. No warning. It just works with yesterday's vars.

```bash
# This works correctly (old config ships):
wrangler deploy --dry-run

# This silently ships stale config:
# 1. Edit wrangler.jsonc (change a var)
# 2. wrangler deploy --dry-run (passes, shows old config)
# 3. wrangler deploy (silently uses the old wrangler.json from dist/)

# What you must do:
bun run build && bunx wrangler deploy
```

We learned this the hard way. Now it's in `CLAUDE.md` so nobody learns it twice.

The other win: **D1 is right there**. It's not a hop to another AWS region. The database runs in the same data center, so a query from the Worker to D1 is local and fast. No networking between your app and your data.

## The Routing Table: Each Page Gets One Choice

Here's what the app looks like:

| Route | Rendering | Why |
|---|---|---|
| `/` | static | Landing page; no data needed, ships as HTML |
| `/new` | static | Onboarding wizard; reads `?handle=` from `window.location`, not Astro |
| `/app` | `prerender = false` | Signed-in surface, `noindex` — search can skip it |
| `/<handle>` | `prerender = false` | Public sheet; must be SSR'd per request because it reads from D1 |
| `/<handle>/edit` | `prerender = false` | Gated by wallet ownership; auth is server-side |
| `/admin` | `prerender = false` | Behind Cloudflare Access; SSR only |

The decision rule is simple: if it has to be in the raw HTML for crawlers to see it, it's SSR'd. If it's client-only state, it ships as static HTML and loads client-side.

## The Sharp Edge: `client:load` vs `client:only`

Here's where the architecture gets interesting—and where we found a footgun.

Profile sheets are posted on Discord, pasted into X. The unfurl bot fetches the URL and reads the raw HTML. If the name is scrambled JavaScript garbage in the source, the unfurl is broken.

So sheets must be **`client:load`, not `client:only`**. The component exists in the HTML; React hydrates it cleanly.

The trick is that *nothing in the sheet randomizes on mount*. Our `Scramble` component—which does a decrypt-on-mount animation—seeds its state with the real text and only animates in an effect:

```typescript
// src/components/sheet/ui.tsx
export function Scramble({ text }: { text: string }) {
  const [out, setOut] = useState(text)  // Initialize with the real text
  const frame = useRef(0)

  useEffect(() => {
    // Only animate AFTER mount, in a browser effect
    frame.current = 0
    const id = setInterval(() => {
      frame.current += 1
      const revealed = Math.floor(frame.current / 2)
      if (revealed >= text.length) {
        setOut(text)
        clearInterval(id)
        return
      }
      setOut(
        text.slice(0, revealed).concat(
          text.slice(revealed).split('').map(c =>
            c === ' ' ? ' ' : GLYPHS[(Math.random() * GLYPHS.length) | 0]
          ).join('')
        )
      )
    }, speed)
    return () => clearInterval(id)
  }, [text, speed])

  return <span>{out}</span>
}
```

Because `useState` is initialized with the real text, the first render—the one the HTML crawler sees—shows the name unscrambled. The animation runs in `useEffect`, which only fires after hydration in the browser. So unfurl bots see a clean name, users see a smooth decrypt animation, and hydration has nothing to fix.

This is why the sheet can be `client:load` and still render correctly in the initial HTML. Every piece of the sheet either derives fresh or seeds with real data—nothing randomizes or lazily loads until after mount.

## SSR That Never Breaks: Defensive Merging

One thing that will burn you in SSR: a malformed row in the database crashes a page render inside a canvas draw call, and suddenly your whole profile 500s.

Giftro avoids this with two patterns:

**1. Pure derivations.** Everything the sheet displays that *isn't stored* lives in `src/lib/sheet/view.ts` as pure functions:

```typescript
export function deriveProgression(quests: readonly Quest[]): Progression {
  const totalXp = quests.reduce((sum, quest) => sum + questXp(quest), 0)
  const level = Math.floor(totalXp / XP_PER_LEVEL) + 1
  // ... returns Progression { totalXp, level, fraction, etc. }
}

export function formatMonth(iso: string | null): string | null {
  if (!iso) return null
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(iso)
  if (!match) return null
  // Parse as string, never as Date
  // (new Date('2021-03-01') is UTC midnight,
  //  which renders as FEB west of Greenwich)
  const month = Number(match[2])
  if (month < 1 || month > 12) return null
  return `${MONTHS[month - 1]} ${match[1]}`
}
```

XP, level, pinning, month labels—none of it is stored. That means it's *always* fresh, can be tested without React, and has nowhere to hide a bug where bad data becomes a runtime crash.

**2. Defensive JSON merging.** The banner animation config is stored as opaque JSON because the animation engine owns its own shape. But the code never assumes a shape:

```typescript
// src/lib/sheet/banner.ts
export function resolveBannerConfig(stored: unknown): AnimationConfig {
  const defaults = getDefaultConfig()
  const source = record(stored)  // Coerce to object, or {}

  // Every field is merged over defaults and range-checked
  return {
    introText: str(source, 'introText', defaults.introText, 60),
    name: str(source, 'name', defaults.name, 60),
    font: {
      family: literal(font.family, FONT_FAMILIES, defaults.font.family),
      size: num(font, 'size', defaults.font.size, 12, 48),
      color: hex(font, 'color', defaults.font.color),
      // ...
    },
    background: backgroundConfig(background, defaults.background),
  }
}
```

A row saved with a typo, a missing field, or data from v1 doesn't crash. The merging functions (`str`, `num`, `hex`, `literal`) coerce anything that doesn't fit back to a sensible default and keep the page alive. The animation engine renders a plain banner instead of throwing inside a draw call.

## Building With Constraints

The real lesson here isn't Astro or Cloudflare specifically. It's that **when you pick a stack that makes the rendering mode explicit per-route, you think harder about what each page actually needs**.

Static pages are cheap and fast. SSR'd pages are cached at the edge. The database is colocated. Routes pick their strategy consciously. The config is baked into the build. Defensive merging keeps malformed data from crashing. Pure derivations keep logic testable without the framework.

We could have built this on any modern framework. But Astro forced the right questions earlier, and the constraint—`output: 'static'` by default—led to a cleaner stack.

If you've ever debugged a slow page that was SSR'd when it didn't need to be, or shipped config that silently reverted to yesterday's version, this architecture will feel like a breath of fresh air.

---

**One footnote:** Shipping fast islands has a sharp edge—we found out the hard way when a single dependency pulled an entire bundling system into the critical path. More on that in the next post.
