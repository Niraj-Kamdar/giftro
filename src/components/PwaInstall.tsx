// The PWA install affordance, F-136.
//
// Chrome fires `beforeinstallprompt` only when the manifest, icons and a
// service worker all agree the app is installable. The event is captured and
// its default suppressed so the browser's own mini-infobar does not appear;
// the deferred prompt is then replayed from a button in the user's own time.
// Firefox and Safari never fire it, so the button simply does not render
// there rather than showing an install that cannot happen.

import { useEffect, useState } from 'react'
import { Download } from '../icons'

/** Not in the DOM lib: the event exists only in browsers that support it. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export function PwaInstall() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null)

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault()
      setDeferred(event as BeforeInstallPromptEvent)
    }
    // After installing, the event is spent and must not be offered again.
    const onInstalled = () => setDeferred(null)

    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  if (!deferred) return null

  const install = async () => {
    await deferred.prompt()
    const choice = await deferred.userChoice
    if (choice.outcome === 'accepted') setDeferred(null)
  }

  return (
    <button
      type="button"
      onClick={() => void install()}
      className="cut-sm flex min-h-11 items-center gap-1.5 border border-white/10 bg-black/60 px-3 font-display text-[10px] tracking-[0.18em] text-white/70 backdrop-blur transition hover:border-white/25 hover:text-white"
    >
      <Download className="h-3.5 w-3.5" /> INSTALL
    </button>
  )
}
