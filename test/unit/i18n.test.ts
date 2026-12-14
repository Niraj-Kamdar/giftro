/**
 * The i18n layer's contract: where a locale comes from, what happens when a
 * message or a whole locale is missing, how params are interpolated, and which
 * direction the document gets.
 */

import { describe, expect, it, vi } from 'vitest'
import {
  createTranslator,
  dirForLocale,
  escapeHtml,
  htmlAttributes,
  interpolate,
  isLocale,
  LOCALES,
  type Locale,
  type MessageKey,
} from '../../src/i18n'
import { ar } from '../../src/i18n/ar'
import { en } from '../../src/i18n/en'
import {
  LOCALE_COOKIE,
  localeCookie,
  localeFromAcceptLanguage,
  localeFromCookie,
  localeFromRequest,
  readCookie,
  resolveLocale,
} from '../../src/i18n/request'

describe('locale resolution', () => {
  it('prefers a valid locale cookie over Accept-Language', () => {
    expect(resolveLocale({ cookie: 'giftro.locale=ar', acceptLanguage: 'en-US,en;q=0.9' })).toBe(
      'ar',
    )
  })

  it('falls through an invalid cookie to Accept-Language', () => {
    expect(resolveLocale({ cookie: 'giftro.locale=de', acceptLanguage: 'ar-EG,ar;q=0.9' })).toBe(
      'ar',
    )
    expect(localeFromCookie('other=1; giftro.locale=ar')).toBe('ar')
    expect(localeFromCookie('giftro.locale=de')).toBeNull()
    expect(localeFromCookie(null)).toBeNull()
  })

  it('honours q-values, region subtags and q=0', () => {
    expect(localeFromAcceptLanguage('fr-FR, ar-EG;q=0.8, en;q=0.5')).toBe('ar')
    expect(localeFromAcceptLanguage('en-GB;q=0.4, ar;q=0.9')).toBe('ar')
    // q=0 means "not acceptable": Arabic is dropped, English wins.
    expect(localeFromAcceptLanguage('ar;q=0, en;q=0.5')).toBe('en')
    // Equal q-values: header order decides.
    expect(localeFromAcceptLanguage('ar, en')).toBe('ar')
    expect(localeFromAcceptLanguage('en, ar')).toBe('en')
  })

  it('ignores unknown languages and the wildcard', () => {
    expect(localeFromAcceptLanguage('fr-FR, *;q=0.5')).toBeNull()
    expect(resolveLocale({ acceptLanguage: 'fr-FR' })).toBe('en')
    expect(resolveLocale({})).toBe('en')
  })

  it('reads the locale off a Request', () => {
    const request = new Request('https://giftro.fun/help', {
      headers: { cookie: 'giftro.locale=ar', 'accept-language': 'en' },
    })
    expect(localeFromRequest(request)).toBe('ar')
    expect(localeFromRequest(new Request('https://giftro.fun/help'))).toBe('en')
  })

  it('reads a dotted cookie name without truncating the value', () => {
    expect(readCookie('giftro.locale=ar; other=1', LOCALE_COOKIE)).toBe('ar')
    expect(readCookie('other=1; giftro.locale=en', LOCALE_COOKIE)).toBe('en')
    expect(readCookie('other=1', LOCALE_COOKIE)).toBeNull()
    expect(readCookie(null, LOCALE_COOKIE)).toBeNull()
  })

  it('serialises a site-wide, year-long cookie', () => {
    const cookie = localeCookie('ar')
    expect(cookie).toContain('giftro.locale=ar')
    expect(cookie).toContain('Path=/')
    expect(cookie).toContain('SameSite=Lax')
    expect(cookie).toMatch(/Max-Age=\d+/)
  })

  it('knows which strings are locales', () => {
    expect(LOCALES).toEqual(['en', 'ar'])
    expect(isLocale('ar')).toBe(true)
    expect(isLocale('ar-EG')).toBe(false)
    expect(isLocale(null)).toBe(false)
  })
})

describe('message fallback', () => {
  it('uses the locale translation when it exists', () => {
    expect(createTranslator('ar').t('nav.help')).toBe(ar['nav.help'])
    expect(createTranslator('ar').t('nav.help')).not.toBe(en['nav.help'])
  })

  it('falls back to English for a key the locale has not translated', () => {
    // The Arabic dictionary is deliberately partial.
    expect(ar['landing.mint.heading']).toBeUndefined()
    expect(createTranslator('ar').t('landing.mint.heading')).toBe(en['landing.mint.heading'])
  })

  it('falls back to English for a locale with no dictionary', () => {
    const missing = createTranslator('de' as Locale)
    expect(missing.locale).toBe('de')
    expect(missing.t('nav.help')).toBe(en['nav.help'])
    expect(missing.dir).toBe('ltr')
  })

  it('returns the key itself, with a dev warning, when no dictionary has it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(createTranslator('en').t('no.such.key' as MessageKey)).toBe('no.such.key')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no.such.key'))
    warn.mockRestore()
  })

  it('keeps every Arabic key inside the English key set and non-empty', () => {
    for (const [key, value] of Object.entries(ar)) {
      expect(en, key).toHaveProperty(key)
      expect(value.length, key).toBeGreaterThan(0)
    }
  })
})

describe('interpolation', () => {
  it('fills named placeholders', () => {
    expect(interpolate('Hello {name}, {count} new', { name: 'Ada', count: 3 })).toBe(
      'Hello Ada, 3 new',
    )
  })

  it('leaves a placeholder with no param visible', () => {
    expect(interpolate('Hello {name}')).toBe('Hello {name}')
  })

  it('does not re-interpolate an inserted value', () => {
    expect(interpolate('{a}', { a: '{b}', b: 'no' })).toBe('{b}')
  })

  it('treats $-patterns in a value literally', () => {
    expect(interpolate('price: {value}', { value: "$& $` $'" })).toBe("price: $& $` $'")
  })

  it('escapes params for HTML contexts but keeps the template markup', () => {
    const { tHtml } = createTranslator('en')
    const hostile = '<img src=x onerror="alert(1)">'
    const rendered = tHtml('locale.switch', { language: hostile })
    expect(rendered).not.toContain('<img')
    expect(rendered).toContain('&lt;img')
    expect(rendered).toContain('Switch language to')
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;')
  })

  it('renders a translated message through the same interpolation', () => {
    expect(createTranslator('ar').t('locale.switch', { language: 'English' })).toBe(
      'تغيير اللغة إلى English',
    )
  })
})

describe('direction', () => {
  it('maps locales to a document direction', () => {
    expect(dirForLocale('en')).toBe('ltr')
    expect(dirForLocale('ar')).toBe('rtl')
    expect(htmlAttributes('en')).toEqual({ lang: 'en', dir: 'ltr' })
    expect(htmlAttributes('ar')).toEqual({ lang: 'ar', dir: 'rtl' })
  })

  it('treats an unknown locale as LTR rather than throwing', () => {
    expect(dirForLocale('de' as Locale)).toBe('ltr')
  })
})
