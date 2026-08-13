import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Award,
  Boxes,
  CalendarDays,
  Github,
  Globe,
  IdCard,
  Instagram,
  Mail,
  MapPin,
  PenLine,
  Rocket,
  Send,
  Trophy,
  Twitter,
  Users,
  type LucideIcon,
} from 'lucide-react'
import QRCode from 'qrcode'

/** Solana Name Service mark — the three slanted bars. */
function SolMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M5.8 16.4h13.4c.4 0 .6.5.3.8l-3 3a.7.7 0 0 1-.5.2H2.6c-.4 0-.6-.5-.3-.8l3-3a.7.7 0 0 1 .5-.2Z" />
      <path d="M5.8 3.6h13.4c.4 0 .6.5.3.8l-3 3a.7.7 0 0 1-.5.2H2.6c-.4 0-.6-.5-.3-.8l3-3a.7.7 0 0 1 .5-.2Z" />
      <path d="M18.2 10H4.8a.7.7 0 0 0-.5.2l-3 3c-.3.3-.1.8.3.8h13.4a.7.7 0 0 0 .5-.2l3-3c.3-.3.1-.8-.3-.8Z" />
    </svg>
  )
}

/** Ethereum Name Service mark — the octahedron. */
function EthMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M12 1.8 5.6 12.2 12 16l6.4-3.8L12 1.8Z" opacity="0.75" />
      <path d="M12 17.3 5.6 13.5 12 22.2l6.4-8.7-6.4 3.8Z" />
    </svg>
  )
}

/** Icons referenced by string in the data files */
const registry: Record<
  string,
  (p: { className?: string; style?: React.CSSProperties }) => React.ReactNode
> = {
  Award,
  CalendarDays,
  Github,
  Globe,
  IdCard,
  Instagram,
  Mail,
  MapPin,
  PenLine,
  Rocket,
  Send,
  Trophy,
  Twitter,
  Users,
  SolMark,
  EthMark,
} as Record<
  string,
  LucideIcon | ((p: { className?: string; style?: React.CSSProperties }) => React.ReactNode)
>

export function Icon({
  name,
  className,
  style,
}: {
  name: string
  className?: string
  style?: React.CSSProperties
}) {
  const Cmp = registry[name] ?? Boxes
  return <Cmp className={className} style={style} />
}

/* ── Accents ────────────────────────────────────────────────────────────── */

/** Panels, cards and meters all key off one of these. */
export const ACCENT = {
  aqua: '#00f5d4',
  sky: '#00bbf9',
  lavender: '#9b5de5',
  pink: '#f15bb5',
  banana: '#fee440',
  steel: '#8ea0c0',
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
          <span className="font-data text-[10px] tracking-widest text-white/45">{meta}</span>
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
  return (
    <span
      className={`cut-sm border px-2 py-0.5 font-display text-[10px] font-semibold tracking-[0.2em] ${className}`}
      style={{
        color: c,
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
      className="slab cut-sm relative overflow-hidden px-3 py-2.5"
      style={{ '--accent': ACCENT[accent] } as React.CSSProperties}
    >
      <span className="tick absolute inset-y-0 left-0 w-[2px]" />
      <div className="mb-1 flex items-center gap-1.5 text-white/40">
        {icon && <span style={{ color: ACCENT[accent] }}>{icon}</span>}
        <span className="font-display text-[9px] tracking-[0.22em]">{label}</span>
      </div>
      <div className="font-display text-xl leading-none font-bold text-white">{value}</div>
      {sub && <div className="mt-1 font-data text-[9px] text-white/35">{sub}</div>}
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
                ? `linear-gradient(180deg, #00f5d4, #00bbf9 ${(i / segments) * 140}%, #9b5de5)`
                : 'rgba(255,255,255,0.07)',
            boxShadow: i < lit && i > lit - 4 ? '0 0 8px rgba(0,245,212,0.8)' : 'none',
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

  useEffect(() => {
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
  }, [text, speed])

  return <span className={className}>{out}</span>
}

/* ── Fancy QR ───────────────────────────────────────────────────────────── */

/**
 * A real, scannable QR — encoded with error-correction H so the middle can be
 * punched out for the mark. Modules are drawn as dots and the three finder
 * eyes as rounded squares, which is what makes the "designer QR" read.
 */
export function FancyQR({ text, className = '' }: { text: string; className?: string }) {
  const { count, dots } = useMemo(() => {
    const qr = QRCode.create(text, { errorCorrectionLevel: 'H' })
    const size = qr.modules.size
    const data = qr.modules.data

    // Modules covered by the three finder eyes, which we redraw by hand.
    const inEye = (r: number, c: number) =>
      (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7)

    // Punched-out centre for the mark. ECC-H tolerates the loss.
    const mid = (size - 1) / 2
    const hole = Math.max(2, Math.round(size * 0.11))
    const inHole = (r: number, c: number) =>
      Math.abs(r - mid) <= hole && Math.abs(c - mid) <= hole

    const out: [number, number][] = []
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (data[r * size + c] && !inEye(r, c) && !inHole(r, c)) out.push([r, c])
      }
    }
    return { count: size, dots: out }
  }, [text])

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
          <stop offset="0%" stopColor="#00f5d4" />
          <stop offset="38%" stopColor="#00bbf9" />
          <stop offset="72%" stopColor="#9b5de5" />
          <stop offset="100%" stopColor="#f15bb5" />
        </linearGradient>
      </defs>
      {dots.map(([r, c]) => (
        <circle key={`${r}-${c}`} cx={c + 0.5} cy={r + 0.5} r={0.42} fill="url(#qrGrad)" />
      ))}
      {eye(0, 0)}
      {eye(0, count - 7)}
      {eye(count - 7, 0)}
      {/* mark sitting in the punched-out centre */}
      <g transform={`translate(${count / 2}, ${count / 2})`}>
        <path
          d="M0,-3.4 L2.95,-1.7 L2.95,1.7 L0,3.4 L-2.95,1.7 L-2.95,-1.7 Z"
          fill="#05050b"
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

/* ── Procedural art (stands in for the user's NFT / uploaded picture) ───── */

function rng(seed: number) {
  let a = seed + 0x9e3779b9
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const ART_PALETTE = ['#00f5d4', '#00bbf9', '#9b5de5', '#f15bb5', '#fee440']

export function GlyphArt({
  seed,
  className = '',
  shapes = 7,
}: {
  seed: number
  className?: string
  shapes?: number
}) {
  const r = rng(seed)
  const bg = ART_PALETTE[(r() * ART_PALETTE.length) | 0]
  const parts = Array.from({ length: shapes }, (_, i) => {
    const kind = r()
    const c = ART_PALETTE[(r() * ART_PALETTE.length) | 0]
    const x = 12 + r() * 76
    const y = 12 + r() * 76
    const s = 8 + r() * 30
    const o = 0.25 + r() * 0.55
    if (kind < 0.34)
      return <circle key={i} cx={x} cy={y} r={s / 2} fill={c} opacity={o} />
    if (kind < 0.67)
      return (
        <rect
          key={i}
          x={x - s / 2}
          y={y - s / 2}
          width={s}
          height={s}
          fill="none"
          stroke={c}
          strokeWidth={1.5}
          opacity={o}
          transform={`rotate(${r() * 90} ${x} ${y})`}
        />
      )
    return (
      <path
        key={i}
        d={`M${x} ${y - s / 2}L${x + s / 2} ${y + s / 2}L${x - s / 2} ${y + s / 2}Z`}
        fill={c}
        opacity={o * 0.8}
      />
    )
  })

  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden>
      <defs>
        <radialGradient id={`g${seed}`} cx="35%" cy="25%">
          <stop offset="0%" stopColor={bg} stopOpacity="0.42" />
          <stop offset="100%" stopColor="#07060c" stopOpacity="1" />
        </radialGradient>
      </defs>
      <rect width="100" height="100" fill={`url(#g${seed})`} />
      <g>
        {Array.from({ length: 10 }, (_, i) => (
          <line
            key={`h${i}`}
            x1="0"
            x2="100"
            y1={i * 10}
            y2={i * 10}
            stroke="#ffffff"
            strokeOpacity="0.05"
          />
        ))}
      </g>
      {parts}
    </svg>
  )
}
