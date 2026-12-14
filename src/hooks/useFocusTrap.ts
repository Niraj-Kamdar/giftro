// Stay in the dialog while it is open, and give focus back when it closes
// (X-146).
//
// `aria-modal="true"` is a promise that the rest of the page is unavailable.
// Without moving focus into the dialog and keeping Tab inside it, a keyboard
// user is still walking the page behind the overlay -- the promise is a lie
// and the dialog is unreachable in practice. Escape handling lives with each
// dialog; this is just focus.

import { useEffect, type RefObject } from 'react'

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

export function useFocusTrap(ref: RefObject<HTMLElement | null>, active = true): void {
  useEffect(() => {
    const node = ref.current
    if (!active || !node) return

    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null

    const focusable = (): HTMLElement[] =>
      Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (element) => !element.hasAttribute('hidden') && element.getAttribute('aria-hidden') !== 'true',
      )

    // The dialog itself is the fallback: an empty dialog still has to hold focus.
    const first = focusable()[0] ?? node
    first.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return

      const items = focusable()
      if (items.length === 0) {
        event.preventDefault()
        node.focus()
        return
      }

      const firstItem = items[0]
      const lastItem = items[items.length - 1]
      const current = document.activeElement

      if (event.shiftKey && (current === firstItem || !node.contains(current))) {
        event.preventDefault()
        lastItem.focus()
      } else if (!event.shiftKey && (current === lastItem || !node.contains(current))) {
        event.preventDefault()
        firstItem.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      // Give focus back unless it has moved somewhere else on its own. When
      // the dialog unmounts the browser drops focus to <body>, which counts
      // as "was inside"; a click on the page behind does not.
      const active = document.activeElement
      const focusWasInside = !active || active === document.body || node.contains(active)
      if (focusWasInside) previous?.focus()
    }
  }, [ref, active])
}
