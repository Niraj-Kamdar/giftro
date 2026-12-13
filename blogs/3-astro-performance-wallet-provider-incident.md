---
title: "The Bug That Looked Like Nothing Was Wrong: A 2.9MB Lesson in React.lazy"
description: How a client:only page shipped a 2.9MB wallet stack with zero errors, zero warnings, and every chunk 200ing—and why React.lazy means unreachable, not deferred.
date: 2026-08-25
author: Niraj Kamdar
tags: [astro, performance, react, bundling]
---

# The Bug That Looked Like Nothing Was Wrong: A 2.9MB Lesson in React.lazy

You've probably been there: a page that just... doesn't work. But the network tab says everything is 200. DevTools shows no errors. The code ran. Every chunk arrived. So why is it a black screen?

This is the story of how Giftro's `/app` page—a Solana directory where you search for profiles and see what your wallet owns—silently shipped a black screen for two seconds because of a 2.9 megabyte JavaScript bundle that the page didn't actually need. The invisible part? The page threw no errors. The network tab looked fine. Everything was 200. It just... didn't render until a completely unrelated chunk from an EVM wallet library finished loading.

## The Setup

If you haven't read how Giftro's routing strategy works, the short version: pages opt into server rendering per-route, and `/app` is one of the client-only ones.

The `/app` page is the signed-in surface: a search box at the top, and below it, one quiet line telling you what your wallet owns. It's marked `client:only` because nothing on it is worth indexing—the search and the wallet strip are both live-only, so there's nothing in the initial HTML.

Here's the critical detail: **the page says "no wallet needed to look"** right on the screen. You can search the entire Solana directory without connecting anything. Only when you want to *see what you own* do you need to authenticate. So the page has one job before you click: show the search box, fast.

## The Incident

Someone wrapped the entire `/app` shell in `WalletProvider` at the component level. It makes intuitive sense—the whole page needs wallet features, so put it at the root. Except it didn't.

`WalletProvider` is only ~134 kB. But that import doesn't just pull in the provider itself. It statically imports Privy's index, `useActiveWallet`, `toViemAccount`—the entire EVM half of the wallet adapter stack. Giftro never calls any of it. But Vite's bundler doesn't know that. A static import is a static import.

So the bundle graph looked like this:

```
[AppShell component]
  ↓ static import
[WalletProvider] (~134 kB)
  ↓ static import (doesn't know we never use it)
[Privy index + EVM stack] (~2.7 MB of unused code)
```

But here's the killer: the page is `client:only`, which means **nothing goes in the initial HTML**. The browser gets an empty page and a script tag that loads `app.js`. That script doesn't exist until this bundle graph—all 2.9 MB of it—finishes loading from the network.

So the sequence was:

1. Browser loads `/app`
2. HTML is empty (nothing to render yet)
3. Browser downloads `app.js` (2.9 MB)
4. Script executes, React mounts, the page appears

Two seconds of black screen. No error. No console warning. Every chunk 200. The page just wasn't there until everything arrived.

## Why It Was Invisible

This is the evil part. If the page had been `client:load` (which renders the page shell in HTML and hydrates it), the SSR size limit would have caught it immediately—Astro would refuse to ship a 2.9 MB server bundle.

But `client:only` has no such guard. The entire page is client JavaScript. There's nothing to measure against until it's already broken.

The DevTools network tab looked normal because it *was* normal—the chunks were arriving, they were 200, the byte count was high but not unheard-of for a modern app. No 503. No timeout. No red X. Just a very slow first paint.

And because the page is Solana-only and this is EVM code, there was no code path that would actually *fail*. The bundle loaded, the code executed, the page rendered. It just took a couple of seconds because the user had to download millions of bytes of code their wallet would never run.

## The Fix

The answer: don't put `WalletProvider` at the root. Read the session cookie first—that's one GET, no wallet stack at all.

`useSession()` is a hook that checks `/api/auth/session`. It's cheap. It returns three things:

- `checked`: whether the server answered yet
- `address`: the authenticated wallet (or null if signed out)
- `profile`: the profile this wallet owns (or null if it doesn't own one)

No Privy. No adapter. Just a HTTP request that proves who you are.

Then, when someone actually clicks the CONNECT button, mount `WalletProvider` behind `React.lazy`:

```tsx
const WalletProvider = lazy(() =>
  import('../providers/WalletProvider').then((module) => ({ 
    default: module.WalletProvider 
  })),
)
```

`lazy()` is not the same as "this code runs later." It means "this code is not reachable from the entry chunk." Vite builds it into a separate file. The bundler doesn't know if it'll ever be used, so it leaves it out of the initial bundle.

When you click, the component suspends, the chunk downloads, and the provider mounts. Total: 134 kB on-demand, instead of 2.9 MB upfront.

The page went from 2.9 MB to 299 kB on the critical path.

## The Generalizable Lesson

The rule that matters: **`React.lazy` means unreachable, not deferred.**

There's a tempting pattern where you write:

```tsx
// Don't do this:
import WalletProvider from './WalletProvider'
export function App() {
  const [showWallet, setShowWallet] = useState(false)
  return (
    <div>
      {showWallet ? <WalletProvider>...</WalletProvider> : null}
    </div>
  )
}
```

This *looks* like the provider loads on-demand—it only renders when `showWallet` is true. But Vite sees the static import at the top of the file. The bundler doesn't analyze conditionals. It bundles `WalletProvider` into the entry chunk anyway. The conditional just prevents it from *rendering*. The code still has to download.

The fix is to make it unreachable:

```tsx
// Do this instead:
const WalletProvider = lazy(() => 
  import('./WalletProvider').then(m => ({ default: m.WalletProvider }))
)
export function App() {
  const [showWallet, setShowWallet] = useState(false)
  return (
    <div>
      {showWallet ? <Suspense><WalletProvider>...</WalletProvider></Suspense> : null}
    </div>
  )
}
```

Now the bundler sees a dynamic `import()`. It builds `WalletProvider` into a separate chunk. The code is unreachable until you actually load it.

The check is static: is the import statement reachable from the entry file, yes or no? Not: does this code ever run, yes or no?

## How Giftro Stays Fast

This incident revealed a few structural decisions that kept other pages from the same fate:

**1. Profile sheets are `client:load`, not `client:only`.**

A profile at `/<handle>` needs to exist in the HTML—you paste the link into Discord and X, and the unfurl service reads the raw HTML. So the sheet goes into the server bundle.

But because it's `client:load`, Astro enforces an SSR size limit. If the sheet ever got too heavy, the build would fail. That's what caught the second half of this pattern: Solana minting lives behind `React.lazy` specifically because `src/lib/mint/transaction.ts` is ~370 kB of Umi + Metaplex Core. A static import would break the SSR budget.

**2. Forms are `client:only`, but they don't touch the wallet stack.**

`/new` (the onboarding wizard) and `/<handle>/edit` are both `client:only` and both `client:load`-wrapped with a provider... but they mount the provider at the boundary, not at the root. And the sheet's header—the one piece that appears on every page—uses the cookie-first pattern.

**3. The header reads the session cookie, not the wallet.**

`AccountControl` has two modes. On `/app` and `/edit`, it runs inside a provider and reads the live wallet. On a bare public sheet, it reads the session cookie alone (`useSession`, one GET, no Privy) and lazy-loads the provider on click.

This matters because a public sheet is the only page whose entire job is opening fast for a stranger. Every visitor pays the cost of this hook twice—once for the account button, once for `useIsOwner`. So it must not drag the wallet adapter along with it.

## What It Looks Like When It Works

When the fix landed, the `/app` page rendered instantly—search box visible, header clickable, "no wallet needed to look" right there. The wallet stack doesn't load until someone actually clicks CONNECT.

The experience difference is immediate: you can search the directory while the wallet chunk is still in flight.

## The Deeper Pattern

This bug is a special case of a more general problem: **Astro's `client:only` directive gives you zero visibility into bundle size.** A `client:load` page will error during build if it gets too big. A `client:only` page can ship 2.9 MB of JavaScript, throw no error, and look like it's just slow.

The fix is a habit: whenever an island grows a wallet-shaped import (or a chart library, or a video player, or anything heavy), ask: does this really need to be in the initial bundle? If the answer is no, use `React.lazy`. If you're unsure, check the output of `bun run build` and look at the chunk sizes—a 2.9 MB chunk is not subtle.

And on Solana-only pages that need wallet features, read the cookie first. That one GET—one round trip to prove you're authenticated—is cheaper than pulling the entire Privy bundle into the entry chunk. Your users' first paint will thank you.
