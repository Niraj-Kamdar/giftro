/**
 * The other two ways to support the project, and who builds it.
 *
 * Deliberately next to "FORGED WITH GIFTRO" rather than in the mint dialog:
 * starring the repo costs nothing and helps more than a dollar does, so it
 * should not be gated behind a payment flow. Somebody who closed the mint
 * dialog is exactly the person this is for.
 */

import { Github, Heart } from './icons'

export const GITHUB_URL = 'https://github.com/Niraj-Kamdar/giftro'
export const METASQUARE_URL = 'https://metasquare.tech'

export function SupportLinks({ className = '' }: { className?: string }) {
  return (
    <div
      className={`flex flex-wrap items-center justify-center gap-x-4 gap-y-2 font-data text-[10px] tracking-[0.18em] text-white/55 ${className}`}
    >
      <a
        href={GITHUB_URL}
        target="_blank"
        rel="noreferrer noopener"
        className="flex min-h-11 items-center gap-1.5 transition hover:text-white/60"
      >
        <Github className="h-3 w-3" />
        STAR ON GITHUB
      </a>

      <span className="hidden h-3 w-px bg-white/10 sm:block" />

      <a href="/terms" className="transition hover:text-white/60">
        TERMS
      </a>

      <a href="/privacy" className="transition hover:text-white/60">
        PRIVACY
      </a>

      <a href="/report" className="transition hover:text-white/60">
        REPORT
      </a>

      <span className="hidden h-3 w-px bg-white/10 sm:block" />

      <span className="flex items-center gap-1.5">
        <Heart className="h-3 w-3" />
        BUILT BY
        <a
          href={METASQUARE_URL}
          target="_blank"
          rel="noreferrer noopener"
          className="inline-flex min-h-11 items-center text-white/55 transition hover:text-white/70"
        >
          METASQUARE LABS
        </a>
      </span>
    </div>
  )
}
