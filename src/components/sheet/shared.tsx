// Pieces that appear identically on both the individual and the org sheet.

import { useEffect, useRef, useState } from 'react'
import { Copy, Pause, Pencil, Play, QrCode, Signal, Sparkles } from 'lucide-react'
import {
  ACCENT,
  Brackets,
  FancyQR,
  GhostButton,
  GlyphArt,
  Icon,
  Panel,
  PanelHead,
  type AccentName,
} from './ui'
import { useAnimationFrames } from '../../hooks/useAnimationFrames'
import { renderFrame } from '../../lib/canvasRenderer'
import {
  createBackgroundState,
  updateBackgroundState,
  type BackgroundState,
} from '../../lib/backgroundRenderer'
import type { AnimationConfig } from '../../lib/types'
import { commHref } from '../../lib/sheet/view'
import type { Comm } from '../../lib/validation/profile'

/* ── Banner — the actual Giftro animation, not a mock of one ────────────── */

export function BannerPanel({
  config,
  accent = 'lavender',
  delay = 140,
  editHref,
  bannerUrl,
}: {
  config: AnimationConfig
  accent?: AccentName
  delay?: number
  /** Omitted when the viewer cannot edit, which hides the button. */
  editHref?: string
  /** The rendered GIF, once one exists. Until then there is no markdown to copy. */
  bannerUrl?: string | null
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const bgRef = useRef<BackgroundState | null>(null)
  const { frameState, isPlaying, play, pause, durationMs } = useAnimationFrames(config)
  const [copied, setCopied] = useState(false)

  const { width, height } = config.background

  useEffect(() => {
    bgRef.current = createBackgroundState(config.background.type, width, height)
  }, [config, width, height])

  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d')
    if (!ctx) return

    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    ctx.shadowBlur = 0

    if (bgRef.current) {
      bgRef.current = updateBackgroundState(bgRef.current, width, height)
    }

    renderFrame(ctx, frameState, bgRef.current, {
      width,
      height,
      font: config.font,
      backgroundColor: config.background.color,
    })
  }, [config, frameState, width, height])

  return (
    <Panel
      className="lg:col-span-8"
      accent={accent}
      delay={delay}
      bodyClass="relative flex h-full flex-col"
    >
      <PanelHead
        icon={<Sparkles className="h-3.5 w-3.5" />}
        title="BANNER · GIF"
        meta={`${width}×${height} · ${(durationMs / 1000).toFixed(1)}s`}
        accent={accent}
      />

      <div className="relative flex flex-1 flex-col p-3">
        <div className="cut-sm well relative mx-auto w-full p-2" style={{ maxWidth: width + 16 }}>
          <Brackets accent={accent} />
          <canvas
            ref={canvasRef}
            width={width}
            height={height}
            className="w-full"
            style={{ aspectRatio: `${width}/${height}` }}
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <GhostButton onClick={isPlaying ? pause : play} accent={accent}>
            {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            {isPlaying ? 'PAUSE' : 'PLAY'}
          </GhostButton>

          <span className="flex-1" />

          {editHref && (
            <a href={editHref}>
              <GhostButton accent={accent}>
                <Pencil className="h-3 w-3" /> EDIT BANNER
              </GhostButton>
            </a>
          )}
          {bannerUrl && (
            <GhostButton
              accent={accent}
              onClick={() => {
                void navigator.clipboard?.writeText(`![${config.name}](${bannerUrl})`)
                setCopied(true)
                setTimeout(() => setCopied(false), 1400)
              }}
            >
              <Copy className="h-3 w-3" /> {copied ? 'COPIED' : 'MARKDOWN'}
            </GhostButton>
          )}
        </div>
      </div>
    </Panel>
  )
}

/* ── Scan code ──────────────────────────────────────────────────────────── */

/** Compact QR plate — sits in the identity block, top right. */
export function QrPlate({ url, size = 'h-28 w-28' }: { url: string; size?: string }) {
  const [copied, setCopied] = useState(false)

  return (
    <div className="flex shrink-0 flex-col items-center gap-2">
      <div className="cut edge p-px" style={{ '--accent': ACCENT.aqua } as React.CSSProperties}>
        <div className="cut well p-3">
          <FancyQR text={`https://${url}`} className={size} />
        </div>
      </div>
      {/* The mockup paired this with a PNG download. The QR is an inline SVG, so
          exporting it means rasterising through a canvas — worth doing, but not
          worth a button that silently does nothing until it is. */}
      <div className="flex w-full gap-1.5">
        <GhostButton
          accent="aqua"
          className="flex-1 justify-center"
          onClick={() => {
            void navigator.clipboard?.writeText(`https://${url}`)
            setCopied(true)
            setTimeout(() => setCopied(false), 1400)
          }}
        >
          <Copy className="h-3 w-3" /> {copied ? 'COPIED' : 'COPY LINK'}
        </GhostButton>
      </div>
      <span className="font-data text-[9px] tracking-wide text-white/30">SCAN TO OPEN</span>
    </div>
  )
}

/** Standalone QR panel, for layouts with room for the full treatment. */
export function QrPanel({ url, delay = 200 }: { url: string; delay?: number }) {
  return (
    <Panel className="lg:col-span-4" accent="aqua" delay={delay} bodyClass="flex h-full flex-col">
      <PanelHead
        icon={<QrCode className="h-3.5 w-3.5" />}
        title="SCAN CODE"
        meta="SHAREABLE"
        accent="aqua"
      />
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-5">
        <QrPlate url={url} size="h-36 w-36" />
      </div>
    </Panel>
  )
}

/* ── Comms ──────────────────────────────────────────────────────────────── */

const COMM_TONES: readonly AccentName[] = ['aqua', 'sky', 'lavender', 'pink', 'banana']

/** `tone` is a free-text column, so anything unrecognised cycles by position. */
function commTone(comm: Comm, index: number): AccentName {
  if (comm.tone && comm.tone in ACCENT) return comm.tone as AccentName
  return COMM_TONES[index % COMM_TONES.length]
}

/**
 * Takes stored `Comm` records rather than a display-shaped struct, so the sheet
 * renders whatever the edit form saved without a mapping layer in between.
 * Entries with no derivable URL render as plain text — a comms rail full of
 * dead `href="#"` links is worse than one that admits which handles aren't
 * addressable (SNS and ENS names have no canonical web page).
 */
export function CommsRail({ items }: { items: readonly Comm[] }) {
  if (items.length === 0) return null

  return (
    <div className="relative flex flex-wrap items-center gap-2 border-t border-white/10 px-5 py-3 md:px-6">
      <span className="mr-1 flex items-center gap-1.5 font-display text-[9px] tracking-[0.28em] text-white/40">
        <Signal className="h-3 w-3" />
        COMMS
      </span>
      {items.map((comm, index) => {
        const href = commHref(comm)
        const body = (
          <>
            <Icon
              name={comm.icon ?? ''}
              className="h-3.5 w-3.5 opacity-70 transition group-hover:opacity-100"
            />
            <span className="font-data text-[11px] transition group-hover:text-white">
              {comm.handle}
            </span>
          </>
        )
        const style = { '--accent': ACCENT[commTone(comm, index)] } as React.CSSProperties
        const className = 'slab cut-sm group flex items-center gap-1.5 px-2.5 py-1.5 text-white/70'

        return href ? (
          <a
            key={`${comm.label}-${index}`}
            href={href}
            target="_blank"
            rel="noreferrer noopener"
            style={style}
            className={className}
          >
            {body}
          </a>
        ) : (
          <span key={`${comm.label}-${index}`} style={style} className={className} title={comm.label}>
            {body}
          </span>
        )
      })}
    </div>
  )
}

/* ── Avatar ─────────────────────────────────────────────────────────────── */

/** Hex portrait in a level ring. Same object for a person or an org. */
export function Avatar({
  seed,
  level,
  pct,
  size = 'h-36 w-36 md:h-44 md:w-44',
  label,
  overlay,
}: {
  seed: number
  level: number
  pct: number
  size?: string
  label?: string
  overlay?: React.ReactNode
}) {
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
            <stop offset="0%" stopColor="#00f5d4" />
            <stop offset="55%" stopColor="#00bbf9" />
            <stop offset="100%" stopColor="#9b5de5" />
          </linearGradient>
        </defs>
      </svg>

      <div className="hex absolute inset-[19%] overflow-hidden bg-black">
        <GlyphArt seed={seed} className="h-full w-full" shapes={9} />
        {overlay}
      </div>

      <div className="absolute -bottom-1 left-1/2 -translate-x-1/2">
        <div className="cut-sm border border-white/25 bg-[#06060d] px-2.5 py-0.5 font-display text-[11px] font-bold tracking-widest text-white">
          {label ?? `LVL ${level}`}
        </div>
      </div>
    </div>
  )
}
