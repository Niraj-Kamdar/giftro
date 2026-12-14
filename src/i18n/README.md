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
`<html>`. Arabic is `rtl`. Layout mirrors from the attribute, so new UI should
use logical utilities (`ms`/`me`, `ps`/`pe`, `start`/`end`, `border-s`,
`text-start`) rather than `left`/`right`, and direction-dependent icons get
`rtl:rotate-180`.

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
