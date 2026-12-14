# i18n

A hand-rolled, typed message layer. No runtime dependency: the app needs a key
union, a fallback chain and a `dir` value, and that is all of this directory.

| File                 | What it holds                                                                |
| -------------------- | ---------------------------------------------------------------------------- |
| `en.ts`              | The complete English dictionary. It is the source of truth for `MessageKey`. |
| `ar.ts`              | A deliberately partial Arabic dictionary, for fallback and RTL.              |
| `index.ts`           | Locales, direction, interpolation, escaping, `createTranslator`.             |
| `request.ts`         | Locale resolution from cookie → `Accept-Language` → English.                 |
| `LocaleSwitcher.tsx` | The switcher island: writes the cookie, fixes `lang`/`dir`, reloads.         |

## How a page adopts keys

```astro
---
import { createTranslator } from '../i18n'
import { localeFromRequest } from '../i18n/request'

const locale = localeFromRequest(Astro.request)
const { t, dir } = createTranslator(locale)
---

<Base title={t('meta.title')}>
  <h1>{t('landing.parts.heading')}</h1>
  <p>{t('landing.hero.searchHint')}</p>
</Base>
```

- `t(key, params?)` returns plain text: safe in a text node or an attribute
  (Astro escapes those). `{name}` placeholders are filled from `params`.
- `tHtml(key, params?)` is for `set:html`: the template's own markup survives,
  every interpolated param is HTML-escaped.
- `Base.astro` already resolves the locale and sets `lang`/`dir` on `<html>`.
  A page only needs its own `createTranslator` when it renders messages.
- Add every new key to `en.ts` first. `ar.ts` (and any later locale) is
  `Partial<Record<MessageKey, string>>`, so a key it does not translate simply
  falls back.

## Locale resolution

1. The `giftro.locale` cookie, if it holds a supported locale.
2. `Accept-Language`, honouring q-values and region subtags (`ar-EG` → `ar`).
3. `en`.

The switcher writes the cookie and reloads the **same URL**. Locale never
becomes a URL segment: Giftro addresses everything by handle (`/<handle>`), so
a `/ar/...` prefix would shadow handles or rewrite every link.

## Fallback contract

`createTranslator(locale).t(key)` looks up, in order:

1. the key in the active locale,
2. the key in English,
3. the key itself, verbatim, plus a one-time dev warning.

A locale with no dictionary at all behaves like an empty one: everything falls
back to English. A placeholder with no param stays visible (`{name}`) rather
than disappearing, and inserted values are never re-scanned.

## RTL

`dirForLocale` is the only source of `dir`; `Base.astro` spreads it onto
`<html>`. Arabic is `rtl`. Layout mirrors from the attribute, so UI uses logical
utilities (`ms`/`me`, `ps`/`pe`, `start`/`end`, `border-s`, `text-start`) rather
than `left`/`right`. A direction-dependent icon gets `rtl:rotate-180` when it
shows a direction of travel (a row arrow, a back arrow) and
`rtl:-scale-x-100` when it must not turn upside down (an external-link corner
arrow). Media controls and numbers are never mirrored.

### The audit (F-139)

The owned surfaces were swept with one scanner before and after the change:

|        | Physical matches                               | Files |
| ------ | ---------------------------------------------- | ----- |
| Before | 65 (64 utilities; one comment named `right-3`) | 25    |
| After  | 0                                              | 0     |

By family, before: 32 side spacing (`ml`/`mr`/`pl`/`pr`), 17 positioned
`left`/`right`, 10 text alignment (`text-left`/`text-right`), 6 one-sided
borders (`border-l`/`border-r`). No `space-x`/`divide-x`, no physical corner
radius and no inline `marginLeft`-style property survived in the owned files.
`UtilityDock`'s fixed `right-3` became `end-3`, so the dock follows the
document corner rather than staying on the physical right.

`test/unit/rtl-guard.test.ts` keeps it from rotting. It walks the audited paths
through `test/helpers/rtl.ts` and fails on any of those families, including
CSS declarations and inline style keys. Genuine exceptions go in its
`EXCEPTIONS` list with a required reason; an exception that stops matching
fails as stale, so the list cannot become a set of permanent free passes. The
list is empty today.

Component tests render representative surfaces under `dir="rtl"` and apply the
same scanner to the rendered HTML: the sheet header
(`src/components/sheet/rtl.test.tsx`), search results
(`src/components/search/rtl.test.tsx`) and the editor tabs
(`src/components/editor/EditorTabs.test.tsx`). They assert that the document
carries the direction `dirForLocale('ar')` resolves to and that the markup uses
logical classes (`ms-3`, `ps-4`, `start-0`, `text-start`, `rtl:rotate-180`).

### What the tests cannot prove

- **Visual mirroring.** jsdom has no layout engine: it can prove `dir` is set
  and that logical utilities are used, not that a row actually renders
  mirrored. Pixel-level check is the browser's job.
- **Arabic shaping and tracking.** The CSS neutralises the wide display
  tracking for `lang="ar"` (`.font-display`, `.font-data`), but how a joined
  script breaks across a line is only visible in a browser. The sheet's
  vertical rail is `writing-mode: vertical-rl`, which has no logical form: the
  rail moves to the inline start, but its glyph orientation does not mirror.
- **Canvas and SVG internals.** The banner canvas, QR modules and aura chart
  draw in physical coordinates by nature; a canvas has no `dir`. Their text is
  not laid out by the browser's bidi engine.
- **Literal arrow glyphs in untranslated copy** (`→`, `←` inside English
  sentences). They are mirrored where they are icons, not where they are
  characters in a string; that resolves when the copy is translated.
- **Third-party UI.** The wallet picker and Privy's own screens are not ours to
  style.
- **Unowned surfaces.** The guard covers only the paths this change owns;
  admin, settings, account, vouch and the rest still need the same sweep.

## Static pages

`/` and the help topic pages are prerendered. They render the default locale at
build time; the inline script in `Base.astro` still applies a saved locale's
`lang`/`dir` before first paint, and the switcher still writes the cookie, but
the text stays as built until those routes are rendered per locale. SSR
surfaces (`/help`) translate immediately. Nothing changes the URL either way.

## Not extracted yet

Chrome and pages below are still hard-coded English and are the next adopters,
roughly in order of reach:

- The sheet, editor, settings, onboarding, `/app`, admin and wallet surfaces.
- Blog pages and post content (`blogs/*.md`).
- The help topic corpus (`src/lib/help/topics.ts`) — content, not chrome.
- The 404, offline, embed and auth pages.
- API error messages and validation text (`src/lib/api`, `src/lib/validation`).
- Emails and any notification copy.
- Date and number formatting (`formatMonth` and friends are locale-blind).

Plural rules are not implemented: messages with counts phrase around it
(`{count} TOPICS`). A locale needing real plural categories should extend
`interpolate` rather than fork the translator.
