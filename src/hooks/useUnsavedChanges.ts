// Warn before throwing away an edit (X-143).
//
// Two exits, because the app has two: a reload or a closed tab fires
// `beforeunload`, and an in-app link is a client-side navigation under
// Astro's ClientRouter, which never fires it. The second is caught in the
// capture phase on document clicks, before the router's own handler.
//
// The confirmation is injectable so a test can answer it without a real
// browser dialog -- and because `window.confirm` blocks the page, which is
// the right trade only for work that would otherwise be lost.

import { useEffect } from 'react'

export const UNSAVED_MESSAGE = 'You have unsaved changes. Leave this page anyway?'

export function useUnsavedChanges(
  dirty: boolean,
  {
    message = UNSAVED_MESSAGE,
    confirm = (text: string) => window.confirm(text),
  }: {
    message?: string
    confirm?: (message: string) => boolean
  } = {},
): void {
  useEffect(() => {
    if (!dirty) return

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      // preventDefault is the standard; returnValue is what Chrome still reads.
      event.preventDefault()
      event.returnValue = message
      return message
    }

    const onClick = (event: MouseEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return

      const anchor = target.closest('a[href]')
      if (!anchor) return

      const href = anchor.getAttribute('href') ?? ''
      // A same-page anchor is not leaving; neither is a download or a new tab.
      if (href.startsWith('#') || anchor.hasAttribute('download')) return
      if (anchor.getAttribute('target') === '_blank') return

      if (!confirm(message)) {
        event.preventDefault()
        event.stopPropagation()
      }
    }

    window.addEventListener('beforeunload', onBeforeUnload)
    document.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      document.removeEventListener('click', onClick, true)
    }
  }, [dirty, message, confirm])
}
