// A copy-to-clipboard affordance shared by the growth panels.
//
// Kept here rather than in each panel because both the referral code and a
// short link are "show a URL, copy it", and the copied state should look the
// same everywhere. A clipboard failure is silent: the text is still visible
// and selectable, so the button is a shortcut, not the only way.

import { useState } from 'react'
import { Check, Copy } from '../icons'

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

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // No clipboard permission: the value is on screen to select by hand.
    }
  }

  return (
    <button
      type="button"
      onClick={copy}
      className={`cut-sm inline-flex items-center gap-1.5 border border-white/10 bg-black/30 px-2.5 py-1.5 font-display text-[9px] tracking-[0.16em] text-white/55 transition hover:border-white/25 hover:text-white ${className}`}
    >
      {copied ? <Check className="h-3 w-3 text-aqua-500" /> : <Copy className="h-3 w-3" />}
      {copied ? 'COPIED' : label}
    </button>
  )
}
