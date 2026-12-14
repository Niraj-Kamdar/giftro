// The locale switcher.
//
// A cookie, not a URL segment: Giftro addresses everything by handle
// (`/<handle>`), so a `/ar/...` prefix would either shadow a handle or change
// every URL. Choosing a language writes `giftro.locale`, fixes `<html lang/dir>`
// immediately, and reloads the same URL so the server can render in it.
//
// Rendered as an Astro island (`client:idle`), so the click handler is the only
// thing that needs a browser; the server render is a plain button.
import { dirForLocale, type Locale } from './index'
import { localeCookie } from './request'

export function LocaleSwitcher({
  locale,
  label,
  reload,
}: {
  locale: Locale
  /** Translated "switch to X" label, built by the page that knows the locale. */
  label: string
  /** Injected by tests; the browser reloads the page it is already on. */
  reload?: () => void
}) {
  const next: Locale = locale === 'en' ? 'ar' : 'en'

  return (
    <button
      type="button"
      lang={next}
      aria-label={label}
      title={label}
      onClick={() => {
        document.cookie = localeCookie(next)
        document.documentElement.lang = next
        document.documentElement.dir = dirForLocale(next)
        ;(reload ?? (() => window.location.reload()))()
      }}
      className="inline-flex min-h-11 items-center px-1 font-display text-[10px] tracking-[0.2em] text-white/55 transition hover:text-white"
    >
      {next.toUpperCase()}
    </button>
  )
}
