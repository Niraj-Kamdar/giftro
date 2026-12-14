// A copy-to-clipboard affordance shared by the growth panels.
//
// Kept here rather than in each panel because both the referral code and a
// short link are "show a URL, copy it", and the copied state should look the
// same everywhere. A clipboard failure is no longer silent: the text is still
// visible and selectable, so the button is a shortcut, but the toast says
// whether the copy actually happened (X-136).

import { useEffect, useState } from 'react'
import { Check, Copy } from '../icons'
import { useToast } from '../feedback/toast-context'

export function CopyButton({
  text,
  label = 'COPY',
  className = '',
}: {
  text: string
  label?: string
  className?: string
}) {
  const [copied, setCopied] = useState(false)
  const toast = useToast()

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      toast('Copied to clipboard', 'success')
    } catch {
      toast('Could not copy — select the text and copy it by hand', 'error')
    }
  }

  return (
    <button
      type="button"
      onClick={() => void copy()}
      className={`cut-sm inline-flex items-center gap-1.5 border border-white/10 bg-black/30 px-2.5 py-1.5 font-display text-[9px] tracking-[0.16em] text-white/55 transition hover:border-white/25 hover:text-white ${className}`}
    >
      {copied ? <Check className="h-3 w-3 text-aqua-500" /> : <Copy className="h-3 w-3" />}
      {copied ? 'COPIED' : label}
    </button>
  )
}
