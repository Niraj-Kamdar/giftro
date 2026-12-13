// F-046: ⌘K / Ctrl-K across people, orgs and the site's own pages.
//
// Deliberately wallet-free: it imports the plain fetch wrapper and the icon
// module, nothing from the wallet stack, so mounting it can never put Privy in
// front of first paint. Results come from the same public /api/search the
// search box uses, so a handle found here is found there.

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowRight, Loader2, Search } from '../icons'
import { api } from '../../lib/api/client'
import { filterPalettePages, type PalettePage } from './pages'

type Hit = {
  handle: string
  displayName: string
  title: string | null
  kind: 'USER' | 'ORG'
  seed: number | null
}

type SearchPayload = { results: Hit[] }

type Item = { kind: 'hit'; hit: Hit } | { kind: 'page'; page: PalettePage }

const itemHref = (item: Item) => (item.kind === 'hit' ? `/${item.hit.handle}` : item.page.href)
const itemKey = (item: Item) => (item.kind === 'hit' ? `hit:${item.hit.handle}` : `page:${item.page.href}`)

export function CommandPalette({
  onNavigate,
}: {
  /** Injected by tests; the browser assigns the location. */
  onNavigate?: (href: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const id = useId()
  // Responses for an older query are dropped rather than painted.
  const requestKeyRef = useRef('')

  const go = (href: string) => {
    setOpen(false)
    if (onNavigate) onNavigate(href)
    else window.location.assign(href)
  }

  // The shortcut is global, so it is bound to the document rather than to the
  // input: ⌘K has to work from anywhere on the page.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        if (open) {
          setOpen(false)
        } else {
          // Opening resets the session here rather than in an effect, so the
          // first render after the shortcut is already the fresh one.
          setQuery('')
          setHits(null)
          setActive(0)
          setOpen(true)
        }
      } else if (event.key === 'Escape') {
        setOpen(false)
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open])

  // Focus and scroll lock are DOM work, which is what an effect is for. The
  // state reset lives in the shortcut handler above.
  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    inputRef.current?.focus()
    return () => {
      document.body.style.overflow = previous
    }
  }, [open])

  useEffect(() => {
    const trimmed = query.trim()
    const key = trimmed
    requestKeyRef.current = key

    if (!trimmed) {
      void Promise.resolve().then(() => setHits(null))
      return () => {
        /* nothing to cancel */
      }
    }

    const timer = setTimeout(() => {
      void (async () => {
        const params = new URLSearchParams({ q: trimmed, pageSize: '6' })
        const result = await api.get<SearchPayload>(`/api/search?${params}`)
        if (requestKeyRef.current !== key) return
        setHits(result.ok ? result.value.results : [])
      })()
    }, 150)

    return () => clearTimeout(timer)
  }, [query])

  if (!open) return null

  const pages = filterPalettePages(query)
  const items: Item[] = [
    ...(hits ?? []).map((hit): Item => ({ kind: 'hit', hit })),
    ...pages.map((page): Item => ({ kind: 'page', page })),
  ]
  const activeIndex = items.length ? Math.min(active, items.length - 1) : -1
  const optionId = (index: number) => `${id}-option-${index}`

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      setOpen(false)
      return
    }
    if (!items.length) return

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : items.length - 1
      setActive((current) => (current + step) % items.length)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      go(itemHref(items[Math.min(active, items.length - 1)]))
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-3 pt-[12vh] backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setOpen(false)
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="cut-sm w-full max-w-lg overflow-hidden border border-white/18 bg-[#0a0a14] shadow-[0_24px_80px_-20px_#000]"
      >
        <div className="flex items-center gap-2 border-b border-white/10 px-3">
          <Search className="h-3.5 w-3.5 shrink-0 text-aqua-500/70" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setActive(0)
            }}
            onKeyDown={onInputKeyDown}
            role="combobox"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
            aria-label="Jump to a person or page"
            placeholder="jump to a person, org or page…"
            autoComplete="off"
            spellCheck={false}
            className="min-h-12 min-w-0 flex-1 bg-transparent font-data text-[13px] text-white outline-none placeholder:text-white/55"
          />
          <kbd className="cut-sm hidden shrink-0 border border-white/10 px-1.5 py-0.5 font-data text-[9px] text-white/45 sm:block">
            ESC
          </kbd>
        </div>

        <ul id={`${id}-list`} role="listbox" className="max-h-[55vh] overflow-y-auto py-1">
          {query.trim() && hits === null && (
            <li className="flex items-center gap-1.5 px-3 py-2 font-data text-[10px] text-white/45">
              <Loader2 className="h-3 w-3 animate-spin" /> searching…
            </li>
          )}

          {items.map((item, index) => {
            const selected = index === activeIndex
            return (
              <li key={itemKey(item)} id={optionId(index)} role="option" aria-selected={selected}>
                <button
                  type="button"
                  onClick={() => go(itemHref(item))}
                  onMouseEnter={() => setActive(index)}
                  className={`flex w-full items-center gap-2.5 px-3 py-2 text-left transition ${
                    selected ? 'bg-aqua-500/12' : ''
                  }`}
                >
                  {item.kind === 'hit' ? (
                    <>
                      <span
                        className={`cut-sm inline-flex shrink-0 items-center border px-1 py-0.5 font-display text-[7px] tracking-[0.16em] ${
                          item.hit.kind === 'ORG'
                            ? 'border-lavender-500/40 text-lavender-500'
                            : 'border-aqua-500/40 text-aqua-500'
                        }`}
                      >
                        {item.hit.kind}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-display text-[12px] text-white">
                          {item.hit.displayName}
                        </span>
                        <span className="block truncate font-data text-[9px] text-white/45">
                          giftro.fun/{item.hit.handle}
                          {item.hit.title && <span> · {item.hit.title}</span>}
                        </span>
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="cut-sm inline-flex shrink-0 items-center border border-white/15 px-1 py-0.5 font-display text-[7px] tracking-[0.16em] text-white/55">
                        PAGE
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-display text-[12px] text-white">
                          {item.page.label}
                        </span>
                        <span className="block truncate font-data text-[9px] text-white/45">
                          {item.page.hint}
                        </span>
                      </span>
                    </>
                  )}
                  <ArrowRight
                    className={`h-3.5 w-3.5 shrink-0 ${selected ? 'text-aqua-500' : 'text-white/25'}`}
                  />
                </button>
              </li>
            )
          })}

          {items.length === 0 && !(query.trim() && hits === null) && (
            <li className="px-3 py-3 font-data text-[10px] text-white/45">
              Nothing by that name, and no page matches.
            </li>
          )}
        </ul>

        <div className="flex items-center gap-3 border-t border-white/10 px-3 py-1.5 font-data text-[9px] text-white/35">
          <span>↑↓ move</span>
          <span>↵ open</span>
          <span>esc close</span>
        </div>
      </div>
    </div>
  )
}
