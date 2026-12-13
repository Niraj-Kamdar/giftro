// F-144: the floating feedback control.
//
// One small trigger, one small panel: a free-text note and the page it came
// from. The API derives everything else (and stores no identity), so this
// never touches the wallet stack and is safe on every page, including the
// sheet's client:load island.
//
// The panel opens upward from the dock in the bottom-right corner, so it works
// at 375px without covering the thing you were reading.

import { useEffect, useRef, useState } from 'react'
import { Check, Loader2, PenLine, X } from './icons'
import { api } from '../lib/api/client'
import { FEEDBACK_MESSAGE_MAX } from '../lib/validation/feedback'

type SendState = 'idle' | 'sending' | 'sent'

export function FeedbackWidget() {
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [state, setState] = useState<SendState>('idle')
  const [error, setError] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (open && state === 'idle') field.current?.focus()
  }, [open, state])

  const close = () => {
    setOpen(false)
    setError('')
    // A sent note leaves a clean slate for the next one; a draft is kept.
    if (state === 'sent') {
      setState('idle')
      setMessage('')
    }
  }

  const send = async () => {
    const trimmed = message.trim()
    if (!trimmed || state === 'sending') return

    setState('sending')
    setError('')
    const result = await api.post<{ id: string }>('/api/feedback', {
      message: trimmed,
      page: window.location.pathname,
    })

    if (result.ok) {
      setState('sent')
      return
    }
    setState('idle')
    setError(result.error.message)
  }

  const remaining = FEEDBACK_MESSAGE_MAX - message.length

  return (
    <div className="relative">
      {open && (
        <div
          role="dialog"
          aria-label="Send feedback"
          onKeyDown={(event) => {
            if (event.key === 'Escape') close()
          }}
          className="cut-sm absolute right-0 bottom-full z-50 mb-2 w-[min(20rem,calc(100vw-1.5rem))] border border-white/18 bg-[#0a0a14] shadow-[0_24px_80px_-20px_#000]"
        >
          <div className="flex items-center justify-between border-b border-white/10 px-3 py-2">
            <span className="font-display text-[10px] tracking-[0.2em] text-white">
              FEEDBACK
            </span>
            <button
              type="button"
              onClick={close}
              aria-label="Close feedback"
              className="flex min-h-11 min-w-11 items-center justify-center text-white/45 transition hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {state === 'sent' ? (
            <div className="px-3 py-5 text-center">
              <Check className="mx-auto h-5 w-5 text-aqua-500" />
              <p className="mt-2 font-display text-[11px] tracking-[0.16em] text-white">
                THANK YOU
              </p>
              <p className="mt-1 font-data text-[10px] leading-relaxed text-white/45">
                It is read by a person, not just counted.
              </p>
              <button
                type="button"
                onClick={close}
                className="cut-sm mt-4 min-h-11 border border-white/10 bg-black/30 px-3 font-display text-[10px] tracking-[0.18em] text-white/65 transition hover:text-white"
              >
                CLOSE
              </button>
            </div>
          ) : (
            <div className="p-3">
              <label htmlFor="feedback-message" className="sr-only">
                Your feedback
              </label>
              <textarea
                id="feedback-message"
                ref={field}
                value={message}
                onChange={(event) => setMessage(event.target.value.slice(0, FEEDBACK_MESSAGE_MAX))}
                rows={4}
                maxLength={FEEDBACK_MESSAGE_MAX}
                placeholder="something broken, missing or confusing…"
                className="thin-scroll w-full resize-y border border-white/10 bg-black/30 p-2 font-data text-[11px] leading-relaxed text-white outline-none placeholder:text-white/35 focus:border-aqua-500/40"
              />

              {error && (
                <p role="alert" className="mt-1.5 font-data text-[10px] text-pink-500">
                  {error}
                </p>
              )}

              <div className="mt-2 flex items-center gap-2">
                <span className="font-data text-[9px] text-white/35">{remaining} left</span>
                <span className="flex-1" />
                <button
                  type="button"
                  onClick={() => void send()}
                  disabled={!message.trim() || state === 'sending'}
                  className="cut-sm flex min-h-11 items-center gap-1.5 border border-aqua-500/40 bg-aqua-500/10 px-3 font-display text-[10px] tracking-[0.18em] text-aqua-500 transition enabled:hover:bg-aqua-500/20 disabled:opacity-40"
                >
                  {state === 'sending' ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin" /> SENDING
                    </>
                  ) : (
                    'SEND'
                  )}
                </button>
              </div>
              <p className="mt-1.5 font-data text-[9px] leading-relaxed text-white/30">
                Goes to the team with this page’s path. No account, email or wallet is attached.
              </p>
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="cut-sm flex min-h-11 items-center gap-1.5 border border-white/10 bg-black/60 px-3 font-display text-[10px] tracking-[0.18em] text-white/55 backdrop-blur transition hover:border-white/25 hover:text-white"
      >
        <PenLine className="h-3.5 w-3.5" /> FEEDBACK
      </button>
    </div>
  )
}
