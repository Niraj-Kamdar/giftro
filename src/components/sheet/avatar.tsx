// Hex portrait in a level ring. Same object for a person or an org.
//
// Kept out of `shared.tsx` because that module is the sheet's whole toolkit:
// importing one avatar from it pulls in the banner animation, the QR code and
// the panel chrome. This file only needs the procedural glyph, so a search row
// or an account menu pays for the portrait and nothing else.

import { useState, type ReactNode } from 'react'
import { AVATAR_WIDTH, mediaVariant } from '../../lib/media/variants'
import { GlyphArt } from './glyph'

export function Avatar({
  seed,
  level,
  pct,
  size = 'h-36 w-36 md:h-44 md:w-44',
  label,
  overlay,
  src,
}: {
  seed: number
  level: number
  pct: number
  size?: string
  /** `null` drops the plate — at small sizes it is wider than the portrait. */
  label?: string | null
  overlay?: ReactNode
  /**
   * An uploaded portrait. Falls back to the seeded glyph when absent *or*
   * when it fails to load: the URL is stored in an opaque JSON column, so a
   * dead link is reachable without a bug, and a broken image icon inside the
   * hex would be worse than the portrait it replaced.
   */
  src?: string | null
}) {
  // Which URL failed, rather than a boolean: replacing a dead portrait with a
  // new upload has to give the new one a chance. Starts null on both server and
  // client, so hydration matches; only an onError after mount can set it.
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const showImage = Boolean(src) && failedSrc !== src

  const r = 54
  const c = 2 * Math.PI * r

  return (
    <div className={`group relative shrink-0 ${size}`}>
      <svg viewBox="0 0 128 128" className="absolute inset-0 h-full w-full">
        <circle cx="64" cy="64" r={r} fill="none" stroke="rgba(255,255,255,0.09)" strokeWidth="3" />
        <circle
          cx="64"
          cy="64"
          r={r}
          fill="none"
          stroke="url(#lvl)"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={`${c * pct} ${c}`}
          transform="rotate(-90 64 64)"
        />
        <g className="spin-slow">
          <circle
            cx="64"
            cy="64"
            r="61"
            fill="none"
            stroke="rgba(255,255,255,0.14)"
            strokeWidth="1"
            strokeDasharray="2 8"
          />
        </g>
        <defs>
          <linearGradient id="lvl" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="var(--color-aqua-500, #00f5d4)" />
            <stop offset="55%" stopColor="var(--color-sky-500, #00bbf9)" />
            <stop offset="100%" stopColor="var(--color-lavender-500, #9b5de5)" />
          </linearGradient>
        </defs>
      </svg>

      <div className="hex absolute inset-[19%] overflow-hidden bg-black">
        {showImage ? (
          <img
            // An uploaded portrait can be megabytes; the hex never shows more
            // than 176 CSS px. The variant is served by /media through the
            // Images binding when the deployment has one, and is the original
            // URL's bytes when it does not -- so this is a hint, not a
            // dependency. 1x/2x rather than a fixed width keeps a small screen
            // from downloading the retina one.
            src={mediaVariant(src!)}
            srcSet={`${mediaVariant(src!, AVATAR_WIDTH / 2)} 1x, ${mediaVariant(src!, AVATAR_WIDTH)} 2x`}
            alt=""
            className="h-full w-full object-cover"
            loading="lazy"
            onError={() => setFailedSrc(src ?? null)}
          />
        ) : (
          <GlyphArt seed={seed} className="h-full w-full" shapes={9} />
        )}
        {overlay}
      </div>

      {label !== null && (
        <div className="absolute inset-x-0 -bottom-1 flex justify-center">
          <div className="cut-sm border border-white/25 bg-[#06060d] px-2.5 py-0.5 font-display text-[11px] font-bold tracking-widest text-white">
            {label ?? `LVL ${level}`}
          </div>
        </div>
      )}
    </div>
  )
}
