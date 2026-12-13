import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion'
import { qrLayout, QR_EYE } from '../../lib/sheet/qr'

/* ── Accents ────────────────────────────────────────────────────────────── */

/**
 * Panels, cards and meters all key off one of these.
 *
 * Each value is a CSS variable with the brand colour as its fallback. The
 * names deliberately match Tailwind's own theme tokens (`--color-aqua-500`
 * …), because the Shell wrapper for a sheet overrides those too: a theme then
 * repaints both the inline styles here and every `text-aqua-500`-style utility
 * inside the sheet, while everything outside it resolves to the brand colour
 * it always was.
 */
export const ACCENT = {
  aqua: 'var(--color-aqua-500, #00f5d4)',
  sky: 'var(--color-sky-500, #00bbf9)',
  lavender: 'var(--color-lavender-500, #9b5de5)',
  pink: 'var(--color-pink-500, #f15bb5)',
  banana: 'var(--color-banana-500, #fee440)',
  steel: 'var(--accent-steel, #8ea0c0)',
} as const

export type AccentName = keyof typeof ACCENT

/* ── Surfaces ───────────────────────────────────────────────────────────── */

/**
 * Notched panel with a 1px gradient rim: outer element is the rim, inner is
 * the fill. Two layers because clip-path eats real borders. The accent flows
 * to both through the --accent custom property.
 */
export function Panel({
  children,
  className = '',
  accent = 'steel',
  bodyClass = '',
  delay = 0,
}: {
  children: ReactNode
  className?: string
  accent?: AccentName
  bodyClass?: string
  delay?: number
}) {
  return (
    <div
      className={`cut edge rise p-px ${className}`}
      style={
        {
          animationDelay: `${delay}ms`,
          '--accent': ACCENT[accent],
        } as React.CSSProperties
      }
    >
      <div className={`cut glass grain relative h-full ${bodyClass}`}>{children}</div>
    </div>
  )
}

export function PanelHead({
  icon,
  title,
  meta,
  accent = 'steel',
}: {
  icon: ReactNode
  title: string
  meta?: ReactNode
  accent?: AccentName
}) {
  return (
    <div className="relative" style={{ '--accent': ACCENT[accent] } as React.CSSProperties}>
      <div className="flex items-center gap-2.5 px-4 py-2.5">
        <span
          className="flex h-5 w-5 items-center justify-center"
          style={{ color: ACCENT[accent] }}
        >
          {icon}
        </span>
        <h2 className="font-display text-[11px] font-semibold tracking-[0.28em] text-white/85">
          {title}
        </h2>
        <span className="mx-1 h-px flex-1 bg-gradient-to-r from-white/12 to-transparent" />
        {meta && (
          <span className="min-w-0 truncate font-data text-[10px] tracking-widest text-white/55">{meta}</span>
        )}
      </div>
      <div className="hairline" />
    </div>
  )
}

/** Corner tick marks — pure decoration, sells the "instrument panel" read */
export function Brackets({ accent = 'aqua' }: { accent?: AccentName }) {
  const base = 'absolute h-3 w-3'
  const style = { borderColor: ACCENT[accent], opacity: 0.6 }
  return (
    <>
      <span className={`${base} left-0 top-0 border-l border-t`} style={style} />
      <span className={`${base} right-0 top-0 border-r border-t`} style={style} />
      <span className={`${base} bottom-0 left-0 border-b border-l`} style={style} />
      <span className={`${base} bottom-0 right-0 border-b border-r`} style={style} />
    </>
  )
}

/* ── Small shared pieces ────────────────────────────────────────────────── */

/** Notched chip. Tinted from an accent so it never reads as another grey box. */
export function Chip({
  children,
  accent,
  className = '',
}: {
  children: ReactNode
  accent?: AccentName
  className?: string
}) {
  if (!accent) {
    return (
      <span
        className={`cut-sm border border-white/15 bg-white/6 px-2 py-0.5 font-display text-[10px] font-semibold tracking-[0.2em] text-white/60 ${className}`}
      >
        {children}
      </span>
    )
  }
  const c = ACCENT[accent]
  // The accent as text on its own 12% tint: every one clears AA except the
  // base lavender, which lands at 4.47:1. Lifting it toward white keeps the
  // hue recognisable without changing what the colour means, and follows a
  // theme that remaps lavender rather than pinning one hex.
  const text = accent === 'lavender' ? `color-mix(in srgb, ${c} 80%, white)` : c
  return (
    <span
      className={`cut-sm border px-2 py-0.5 font-display text-[10px] font-semibold tracking-[0.2em] ${className}`}
      style={{
        color: text,
        borderColor: `color-mix(in srgb, ${c} 45%, transparent)`,
        background: `color-mix(in srgb, ${c} 12%, transparent)`,
      }}
    >
      {children}
    </span>
  )
}

/** A single readout: big value, small label. The page's numeric voice. */
export function Stat({
  label,
  value,
  sub,
  icon,
  accent = 'steel',
}: {
  label: string
  value: string
  sub?: string
  icon?: ReactNode
  accent?: AccentName
}) {
  return (
    <div
      className="slab cut-sm relative overflow-hidden px-2 py-2.5 sm:px-3"
      style={{ '--accent': ACCENT[accent] } as React.CSSProperties}
    >
      <span className="tick absolute inset-y-0 left-0 w-[2px]" />
      <div className="mb-1 flex items-center gap-1.5 text-white/55">
        {icon && <span style={{ color: ACCENT[accent] }}>{icon}</span>}
        <span className="min-w-0 font-display text-[9px] tracking-[0.22em]">{label}</span>
      </div>
      <div className="font-display text-xl leading-none font-bold text-white">{value}</div>
      {sub && <div className="mt-1 font-data text-[9px] text-white/55">{sub}</div>}
    </div>
  )
}

/** Segmented XP meter. Reads as an instrument, not a web progress bar. */
export function Meter({ pct, segments = 40 }: { pct: number; segments?: number }) {
  const lit = Math.round((pct / 100) * segments)
  return (
    <div className="well cut-sm flex h-4 items-center gap-[2px] px-1">
      {Array.from({ length: segments }, (_, i) => (
        <span
          key={i}
          className="h-2 flex-1 transition-opacity"
          style={{
            background:
              i < lit
                ? `linear-gradient(180deg, var(--color-aqua-500, #00f5d4), var(--color-sky-500, #00bbf9) ${(i / segments) * 140}%, var(--color-lavender-500, #9b5de5))`
                : 'rgba(255,255,255,0.07)',
            boxShadow:
              i < lit && i > lit - 4
                ? '0 0 8px color-mix(in srgb, var(--color-aqua-500, #00f5d4) 80%, transparent)'
                : 'none',
          }}
        />
      ))}
    </div>
  )
}

export function GhostButton({
  children,
  onClick,
  accent,
  className = '',
}: {
  children: ReactNode
  onClick?: () => void
  accent?: AccentName
  className?: string
}) {
  return (
    <button
      onClick={onClick}
      style={accent ? ({ '--accent': ACCENT[accent] } as React.CSSProperties) : undefined}
      className={`cut-sm slab flex items-center gap-1.5 px-2.5 py-1.5 font-display text-[10px] tracking-[0.2em] text-white/70 hover:text-white ${className}`}
    >
      {children}
    </button>
  )
}

/* ── Text effects ───────────────────────────────────────────────────────── */

const GLYPHS = '▓▒░#$%&@*<>/\\[]{}=+-01'

/** Decrypt-on-mount scramble. Also replays on hover via `key` bump. */
export function Scramble({
  text,
  className = '',
  speed = 28,
}: {
  text: string
  className?: string
  speed?: number
}) {
  const [out, setOut] = useState(text)
  const frame = useRef(0)
  const reducedMotion = usePrefersReducedMotion()

  useEffect(() => {
    // Nothing animates under the preference, and the text prop still has to
    // win when it changes, so the rendered value is chosen below rather than
    // written back into state here.
    if (reducedMotion) return
    frame.current = 0
    const id = setInterval(() => {
      frame.current += 1
      const revealed = Math.floor(frame.current / 2)
      if (revealed >= text.length) {
        setOut(text)
        clearInterval(id)
        return
      }
      setOut(
        text
          .slice(0, revealed)
          .concat(
            text
              .slice(revealed)
              .split('')
              .map((c) => (c === ' ' ? ' ' : GLYPHS[(Math.random() * GLYPHS.length) | 0]))
              .join(''),
          ),
      )
    }, speed)
    return () => clearInterval(id)
  }, [text, speed, reducedMotion])

  return <span className={className}>{reducedMotion ? text : out}</span>
}

/* ── Fancy QR ───────────────────────────────────────────────────────────── */

/**
 * A real, scannable QR — encoded with error-correction H so the middle can be
 * punched out for the mark. Modules are drawn as dots and the three finder
 * eyes as rounded squares, which is what makes the "designer QR" read.
 */
export function FancyQR({ text, className = '' }: { text: string; className?: string }) {
  const { count, dots } = useMemo(() => qrLayout(text), [text])

  const eye = (r: number, c: number) => (
    <g key={`${r}-${c}`}>
      <rect
        x={c + 0.5}
        y={r + 0.5}
        width={6}
        height={6}
        rx={2}
        fill="none"
        stroke="url(#qrGrad)"
        strokeWidth={1}
      />
      <rect x={c + 2} y={r + 2} width={3} height={3} rx={1} fill="url(#qrGrad)" />
    </g>
  )

  return (
    <svg viewBox={`-1 -1 ${count + 2} ${count + 2}`} className={className} shapeRendering="geometricPrecision">
      <defs>
        <linearGradient id="qrGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--color-aqua-500, #00f5d4)" />
          <stop offset="38%" stopColor="var(--color-sky-500, #00bbf9)" />
          <stop offset="72%" stopColor="var(--color-lavender-500, #9b5de5)" />
          <stop offset="100%" stopColor="var(--color-pink-500, #f15bb5)" />
        </linearGradient>
      </defs>
      {dots.map(([r, c]) => (
        <circle key={`${r}-${c}`} cx={c + 0.5} cy={r + 0.5} r={0.42} fill="url(#qrGrad)" />
      ))}
      {eye(0, 0)}
      {eye(0, count - QR_EYE)}
      {eye(count - QR_EYE, 0)}
      {/* mark sitting in the punched-out centre */}
      <g transform={`translate(${count / 2}, ${count / 2})`}>
        <path
          d="M0,-3.4 L2.95,-1.7 L2.95,1.7 L0,3.4 L-2.95,1.7 L-2.95,-1.7 Z"
          fill="var(--sheet-backdrop, #05050b)"
          stroke="url(#qrGrad)"
          strokeWidth={0.55}
        />
        <path
          d="M0,-1.9 L1.65,-0.95 L1.65,0.95 L0,1.9 L-1.65,0.95 L-1.65,-0.95 Z"
          fill="url(#qrGrad)"
        />
      </g>
    </svg>
  )
}
