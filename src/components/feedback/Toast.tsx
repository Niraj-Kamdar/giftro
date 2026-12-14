// Transient feedback for an action that has no place to leave a mark (X-136).
//
// A save leaves no visible change, a copy leaves nothing at all, and a mint
// finishes inside a dialog that then closes -- each of those is exactly the
// case where a person repeats the action because nothing said it worked.
//
// Scope is one island: context cannot cross an Astro island boundary, so each
// island that wants toasts mounts `ToastProvider` and its descendants call
// `useToast` (from `./toast-context`). Outside a provider the hook is a no-op on
// purpose -- a component shared with a surface that has no viewport (the
// sheet's copy button) must not crash for the lack of one.
//
// The viewport is polite by default: a toast never interrupts what is being
// read, and it is dismissible, so it is not the only way out of the message.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Portal } from '../Portal'
import { AlertTriangle, Check, X } from '../icons'
import { ToastContext, type ToastItem, type ToastTone, type PushToast } from './toast-context'

export function ToastProvider({
  children,
  /** How long a toast stays, in ms. Tests shorten it rather than wait. */
  timeout = 4000,
}: {
  children: ReactNode
  timeout?: number
}) {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const nextId = useRef(0)
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id))
  }, [])

  const push = useCallback<PushToast>(
    (message, tone = 'info') => {
      const id = nextId.current++
      // Three at most: a fourth would stack over the controls it is reporting
      // on, and old ones are the ones nobody is reading any more.
      setToasts((current) => [...current.slice(-2), { id, message, tone }])

      const timer = setTimeout(() => {
        dismiss(id)
        timers.current.delete(timer)
      }, timeout)
      timers.current.add(timer)
    },
    [dismiss, timeout],
  )

  // A pending timer must not outlive the island that set it.
  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const timer of pending) clearTimeout(timer)
      pending.clear()
    }
  }, [])

  return (
    <ToastContext.Provider value={push}>
      {children}
      <ToastViewport toasts={toasts} onDismiss={dismiss} />
    </ToastContext.Provider>
  )
}

const TONE: Record<ToastTone, { icon: typeof Check; text: string; border: string }> = {
  info: { icon: Check, text: 'text-white/80', border: 'border-white/15' },
  success: { icon: Check, text: 'text-aqua-500', border: 'border-aqua-500/40' },
  error: { icon: AlertTriangle, text: 'text-pink-500', border: 'border-pink-500/40' },
}

function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[]
  onDismiss: (id: number) => void
}) {
  if (toasts.length === 0) return null

  return (
    <Portal>
      <div
        aria-live="polite"
        aria-relevant="additions"
        className="pointer-events-none fixed inset-x-0 bottom-24 z-[60] flex flex-col items-center gap-2 px-4"
      >
        {toasts.map((toast) => {
          const tone = TONE[toast.tone]
          const Icon = tone.icon
          return (
            <div
              key={toast.id}
              className={`toast-in pointer-events-auto flex w-full max-w-sm items-start gap-2 border bg-[#08080f] px-3 py-2.5 shadow-[0_18px_50px_-20px_#000] ${tone.border}`}
            >
              <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${tone.text}`} aria-hidden />
              <p className={`min-w-0 flex-1 font-data text-[11px] leading-relaxed ${tone.text}`}>
                {toast.message}
              </p>
              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                aria-label="Dismiss notification"
                className="-m-1 flex h-9 w-9 shrink-0 items-center justify-center text-white/45 transition hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )
        })}
      </div>
    </Portal>
  )
}
