// One share affordance for every surface: copy the link, post it to X or
// Telegram, copy a Discord-ready line, or hand it to the OS share sheet when
// there is one. Discord has no share intent, which is why its entry copies
// text rather than opening a URL.
//
// Dependency-free on purpose. A share menu is four links and a clipboard call;
// pulling a popover library in for it would be more code in the bundle than in
// this file. Nothing here imports the wallet stack either, so it is safe on the
// sheet's `client:load` island.
//
// The native item is decided when the menu opens, not during render: the
// server cannot know whether `navigator.share` exists, and computing it in
// state on mount is a hydration mismatch waiting to happen.

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Check, Copy, MarkIcon, Share2 } from '../icons'
import { MARKS } from '../../lib/comms'
import {
  absoluteUrl,
  discordSnippet,
  embedSnippet,
  telegramIntentUrl,
  xIntentUrl,
} from '../../lib/share'
import { isEditableTarget, hasOpenModal } from '../../lib/shortcuts'

type CopyKind = 'link' | 'discord' | 'embed'

/**
 * Clipboard API with the old selection-based fallback. The fallback is not
 * nostalgia: `navigator.clipboard` is undefined on insecure origins, and
 * `http://localhost` during development is exactly one of those.
 */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Permission denied or no clipboard: fall through to the fallback.
  }

  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const copied = document.execCommand('copy')
    document.body.removeChild(area)
    return copied
  } catch {
    return false
  }
}

const ITEM =
  'flex min-h-11 w-full items-center gap-2 px-2.5 py-2 text-left font-data text-[11px] ' +
  'text-white/70 transition hover:bg-white/6 hover:text-white'

export function ShareMenu({
  url,
  title = 'Giftro',
  placement = 'up',
  className = '',
}: {
  /** Absolute or display form; `absoluteUrl` normalises it. */
  url: string
  /** Used for the native sheet and the Discord line. */
  title?: string
  /** Which way the panel opens. The sheet's share strip sits near the bottom. */
  placement?: 'up' | 'down'
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState<CopyKind | null>(null)
  const menuId = useId()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Read when open rather than held in state: no effect has to write it, so
  // there is nothing to mismatch on hydration.
  const canNativeShare = open && typeof navigator !== 'undefined' && !!navigator.share
  const link = absoluteUrl(url)

  useEffect(() => {
    if (!open) return

    root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()

    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      trigger.current?.focus()
    }

    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  // F-147: `s` opens the share menu, the shortcut the help modal lists. Bound
  // to the document so it works before the trigger has focus; ignored while
  // typing so it cannot steal a letter from a form.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key.toLowerCase() !== 's') return
      if (isEditableTarget(event.target as HTMLElement | null)) return
      if (hasOpenModal()) return
      setOpen(true)
    }

    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  const copy = async (kind: CopyKind) => {
    const text =
      kind === 'link'
        ? link
        : kind === 'discord'
          ? discordSnippet(title, url)
          : embedSnippet(url, title)
    if (!(await copyText(text))) return

    setCopied(kind)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(null), 1600)
  }

  const nativeShare = async () => {
    setOpen(false)
    try {
      await navigator.share({ title, text: title, url: link })
    } catch {
      // Dismissing the sheet is a decision, not an error.
    }
  }

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const items = Array.from(
      root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    )
    if (items.length === 0) return

    event.preventDefault()
    const at = items.indexOf(document.activeElement as HTMLElement)
    const step = event.key === 'ArrowDown' ? 1 : -1
    items[(at + step + items.length) % items.length]?.focus()
  }

  return (
    <div ref={root} className={`relative ${className}`}>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((current) => !current)}
        className="cut-sm slab flex min-h-11 items-center gap-1.5 px-4 py-2 font-display text-[11px] tracking-[0.2em] text-white/70 transition hover:text-white"
      >
        <Share2 className="h-3.5 w-3.5" /> SHARE SHEET
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label="Share this giftro"
          onKeyDown={onMenuKeyDown}
          className={`cut-sm absolute right-0 z-40 w-60 border border-white/15 bg-[#0a0a14] p-1.5 shadow-[0_18px_50px_-20px_#000] ${
            placement === 'up' ? 'bottom-full mb-2' : 'top-full mt-2'
          }`}
        >
          <p className="truncate px-2.5 pt-1 pb-2 font-data text-[9px] tracking-[0.08em] text-white/40">
            {link}
          </p>

          {canNativeShare && (
            <button type="button" role="menuitem" onClick={() => void nativeShare()} className={ITEM}>
              <Share2 className="h-3.5 w-3.5 shrink-0" /> SHARE…
            </button>
          )}

          <button type="button" role="menuitem" onClick={() => void copy('link')} className={ITEM}>
            {copied === 'link' ? (
              <Check className="h-3.5 w-3.5 shrink-0 text-aqua-500" />
            ) : (
              <Copy className="h-3.5 w-3.5 shrink-0" />
            )}
            {copied === 'link' ? 'LINK COPIED' : 'COPY LINK'}
          </button>

          <a
            role="menuitem"
            href={xIntentUrl(url, title)}
            target="_blank"
            rel="noreferrer noopener"
            className={ITEM}
            onClick={() => setOpen(false)}
          >
            <MarkIcon mark={MARKS.XMark} className="h-3.5 w-3.5 shrink-0" /> SHARE ON X
          </a>

          <a
            role="menuitem"
            href={telegramIntentUrl(url, title)}
            target="_blank"
            rel="noreferrer noopener"
            className={ITEM}
            onClick={() => setOpen(false)}
          >
            <MarkIcon mark={MARKS.TelegramMark} className="h-3.5 w-3.5 shrink-0" /> SHARE ON
            TELEGRAM
          </a>

          <button
            type="button"
            role="menuitem"
            onClick={() => void copy('discord')}
            className={ITEM}
          >
            {copied === 'discord' ? (
              <Check className="h-3.5 w-3.5 shrink-0 text-aqua-500" />
            ) : (
              <Copy className="h-3.5 w-3.5 shrink-0" />
            )}
            {copied === 'discord' ? 'COPIED FOR DISCORD' : 'COPY FOR DISCORD'}
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => void copy('embed')}
            className={ITEM}
          >
            {copied === 'embed' ? (
              <Check className="h-3.5 w-3.5 shrink-0 text-aqua-500" />
            ) : (
              <Copy className="h-3.5 w-3.5 shrink-0" />
            )}
            {copied === 'embed' ? 'EMBED COPIED' : 'COPY EMBED'}
          </button>
        </div>
      )}
    </div>
  )
}
