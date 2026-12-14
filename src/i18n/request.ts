/**
 * Where a request's locale comes from, in order:
 *
 *   1. the `giftro.locale` cookie (an explicit choice, so it wins),
 *   2. `Accept-Language` (the browser's preference, q-values honoured),
 *   3. English.
 *
 * Pure string functions rather than Astro helpers: the pages, the middleware-
 * free layouts and the tests all need the same answer, and a `Request` is a
 * web-standard object the Worker already has.
 */
import { DEFAULT_LOCALE, isLocale, type Locale } from './index'

export const LOCALE_COOKIE = 'giftro.locale'
export const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

/** One cookie out of a `Cookie` header, decoded; null when absent or malformed. */
export function readCookie(cookieHeader: string | null | undefined, name: string): string | null {
  if (!cookieHeader) return null
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=')
    if (separator === -1) continue
    if (part.slice(0, separator).trim() !== name) continue
    const raw = part.slice(separator + 1).trim()
    try {
      return decodeURIComponent(raw)
    } catch {
      return raw
    }
  }
  return null
}

export function localeFromCookie(cookieHeader: string | null | undefined): Locale | null {
  const value = readCookie(cookieHeader, LOCALE_COOKIE)
  return isLocale(value) ? value : null
}

/**
 * The best supported locale in an `Accept-Language` header.
 *
 * Ranges are sorted by q-value (a stable sort keeps the header order for
 * ties), `q=0` means "not acceptable" and is dropped, region subtags fall back
 * to their base language (`ar-EG` → `ar`), and `*` is skipped because it says
 * nothing about which language to pick.
 */
export function localeFromAcceptLanguage(header: string | null | undefined): Locale | null {
  if (!header) return null

  const ranges = header
    .split(',')
    .map((range, index) => {
      const [tag = '', ...params] = range.trim().split(';')
      const q = params.map((param) => param.trim()).find((param) => param.startsWith('q='))
      const quality = q === undefined ? 1 : Number(q.slice(2))
      return { tag: tag.trim().toLowerCase(), quality, index }
    })
    .filter((range) => range.tag !== '' && Number.isFinite(range.quality) && range.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index)

  for (const { tag } of ranges) {
    if (tag === '*') continue
    const base = tag.split('-')[0]
    if (isLocale(base)) return base
  }
  return null
}

export function resolveLocale(input: {
  cookie?: string | null
  acceptLanguage?: string | null
}): Locale {
  return (
    localeFromCookie(input.cookie) ??
    localeFromAcceptLanguage(input.acceptLanguage) ??
    DEFAULT_LOCALE
  )
}

export function localeFromRequest(request: Request): Locale {
  return resolveLocale({
    cookie: request.headers.get('cookie'),
    acceptLanguage: request.headers.get('accept-language'),
  })
}

/** The `document.cookie` assignment a switcher makes. A year, site-wide. */
export function localeCookie(locale: Locale): string {
  return `${LOCALE_COOKIE}=${encodeURIComponent(locale)}; Path=/; Max-Age=${LOCALE_COOKIE_MAX_AGE}; SameSite=Lax`
}
