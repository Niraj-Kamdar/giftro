// F-147: the `?` modal. The list comes from lib/shortcuts.ts, so it is the
// same registry the handlers are written against.

import { useEffect, useRef, useState } from 'react'
import { SHORTCUT_GROUPS, isEditableTarget } from '../lib/shortcuts'
import { useFocusTrap } from '../hooks/useFocusTrap'

export function ShortcutsHelp() {
  const [open, setOpen] = useState(false)
  const dialogRef = useRef<HTMLDivElement>(null)
  useFocusTrap(dialogRef, open)

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (isEditableTarget(event.target as HTMLElement | null)) return

      if (event.key === '?') {
        event.preventDefault()
        setOpen((current) => !current)
        return
      }
      if (event.key === 'Escape') setOpen(false)
    }

    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Keyboard shortcuts"
        title="Keyboard shortcuts (?)"
        className="cut-sm flex h-11 w-11 items-center justify-center border border-white/10 bg-black/60 font-display text-[13px] text-white/55 backdrop-blur transition hover:border-white/25 hover:text-white"
      >
        ?
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 px-3 py-[10vh] backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setOpen(false)
          }}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Keyboard shortcuts"
            className="cut-sm w-full max-w-md border border-white/18 bg-[#0a0a14] shadow-[0_24px_80px_-20px_#000]"
          >
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <h2 className="font-display text-[11px] tracking-[0.2em] text-white">
                KEYBOARD SHORTCUTS
              </h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close keyboard shortcuts"
                className="flex min-h-11 min-w-11 items-center justify-center font-data text-[11px] text-white/55 transition hover:text-white"
              >
                ESC
              </button>
            </div>

            <div className="max-h-[60vh] space-y-5 overflow-y-auto px-4 py-4">
              {SHORTCUT_GROUPS.map((group) => (
                <section key={group.id}>
                  <h3 className="mb-2 font-display text-[9px] tracking-[0.22em] text-aqua-500">
                    {group.title}
                  </h3>
                  <ul className="space-y-2.5">
                    {group.shortcuts.map((shortcut) => (
                      <li key={shortcut.id} className="flex items-start gap-3">
                        <span className="flex shrink-0 items-center gap-1 pt-0.5">
                          {shortcut.keys.map((key) => (
                            <kbd
                              key={key}
                              className="cut-sm inline-flex min-w-6 items-center justify-center border border-white/15 bg-black/40 px-1.5 py-0.5 font-data text-[10px] text-white/80"
                            >
                              {key}
                            </kbd>
                          ))}
                          {shortcut.alternative && (
                            <span className="font-data text-[9px] text-white/35">
                              or {shortcut.alternative}
                            </span>
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block font-display text-[11px] text-white/85">
                            {shortcut.label}
                          </span>
                          <span className="block font-data text-[10px] leading-relaxed text-white/45">
                            {shortcut.context}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>

            <p className="border-t border-white/10 px-4 py-2.5 font-data text-[9px] text-white/35">
              Shortcuts are ignored while you are typing in a field.
            </p>
          </div>
        </div>
      )}
    </>
  )
}
