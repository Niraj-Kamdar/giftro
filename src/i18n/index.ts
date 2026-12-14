/**
 * The i18n core: locales, direction, interpolation and the translator.
 *
 * Hand-rolled on purpose. The app needs a typed key union, a fallback chain and
 * a `dir` value; that is a hundred lines, while a runtime library would add a
 * dependency to every island and a second way to spell the same message.
 *
 * Fallback contract, in order:
 *   1. the key in the active locale's dictionary,
 *   2. the key in English (the only complete dictionary),
 *   3. the key itself, verbatim, plus a dev-only warning once per key.
 * A locale with no dictionary at all is treated like one with an empty
 * dictionary: everything falls back to English.
 */
import { ar } from './ar'
import { en, type MessageKey } from './en'

export type { MessageKey }

export type Locale = 'en' | 'ar'
export type Direction = 'ltr' | 'rtl'
export type MessageParams = Record<string, string | number>

export const DEFAULT_LOCALE: Locale = 'en'

/** Every locale the app knows, in menu order. */
export const LOCALES = ['en', 'ar'] as const satisfies readonly Locale[]

/** A language's name in itself, which is what a switcher should show. */
export const LOCALE_NAMES: Record<Locale, string> = {
  en: 'English',
  ar: 'العربية',
}

/**
 * Writing direction per locale. Arabic is the only RTL locale so far; a locale
 * added later has to say its direction here, because guessing from the language
 * tag is how Hebrew ends up rendering LTR.
 */
export const LOCALE_DIRECTIONS: Record<Locale, Direction> = {
  en: 'ltr',
  ar: 'rtl',
}

const DICTIONARIES: Record<Locale, Partial<Record<MessageKey, string>>> = { en, ar }

export function isLocale(value: string | null | undefined): value is Locale {
  return value != null && (LOCALES as readonly string[]).includes(value)
}

export function dirForLocale(locale: Locale): Direction {
  return LOCALE_DIRECTIONS[locale] ?? 'ltr'
}

/** What Base.astro spreads onto `<html>`. */
export function htmlAttributes(locale: Locale): { lang: Locale; dir: Direction } {
  return { lang: locale, dir: dirForLocale(locale) }
}

/**
 * The dictionary for a locale, or English when the locale is unknown. The
 * index access is deliberately not trusted: callers can hand us a value that
 * only claims to be a `Locale` (a cookie, a stale build), and a missing
 * dictionary must degrade to English rather than throw.
 */
export function dictionaryFor(locale: Locale): Partial<Record<MessageKey, string>> {
  return DICTIONARIES[locale] ?? DICTIONARIES[DEFAULT_LOCALE]
}

const PLACEHOLDER = /\{(\w+)\}/g

/**
 * Fills `{name}` placeholders in a single pass.
 *
 * - A placeholder with no matching param is left verbatim (`{name}`), which is
 *   visible in the page and easy to trace back to the message.
 * - Inserted values are never re-scanned, so a param containing `{other}` does
 *   not pull in another param.
 * - The replacement is a function, not a string, so `$&`/`$'` in a value are
 *   literal text instead of `String.replace` patterns.
 */
export function interpolate(template: string, params: MessageParams = {}): string {
  return template.replace(PLACEHOLDER, (placeholder, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : placeholder,
  )
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

/** Escapes text for an HTML attribute or a text node. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char)
}

export interface Translator {
  locale: Locale
  dir: Direction
  /** A plain-text message: safe in a text node or an attribute. */
  t: (key: MessageKey, params?: MessageParams) => string
  /**
   * A message for `set:html`: the template's own markup survives, but every
   * interpolated param is HTML-escaped, so a user-supplied value cannot inject.
   */
  tHtml: (key: MessageKey, params?: MessageParams) => string
}

const warned = new Set<MessageKey>()

function warnMissing(key: MessageKey): void {
  if (!import.meta.env?.DEV || warned.has(key)) return
  warned.add(key)
  console.warn(`[i18n] missing message for "${key}" in every dictionary`)
}

export function createTranslator(locale: Locale): Translator {
  const messages = dictionaryFor(locale)
  const fallback = DICTIONARIES[DEFAULT_LOCALE]

  const templateFor = (key: MessageKey): string => {
    const template = messages[key] ?? fallback[key]
    if (template === undefined) {
      warnMissing(key)
      return key
    }
    return template
  }

  return {
    locale,
    dir: dirForLocale(locale),
    t: (key, params) => interpolate(templateFor(key), params),
    tHtml: (key, params) =>
      interpolate(
        templateFor(key),
        params &&
          Object.fromEntries(
            Object.entries(params).map(([name, value]) => [name, escapeHtml(String(value))]),
          ),
      ),
  }
}
