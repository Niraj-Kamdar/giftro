// Pieces that appear identically on both the individual and the org sheet.

import { useState } from 'react'
import { Copy, MarkIcon, Pause, Pencil, Play, QrCode, Signal, Sparkles } from '../icons'
import { ACCENT, Brackets, FancyQR, GhostButton, Panel, PanelHead, type AccentName } from './ui'
import { useBannerCanvas } from '../../hooks/useBannerCanvas'
import type { AnimationConfig } from '../../lib/types'
import { commHref, commMark } from '../../lib/comms'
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
  const { canvasRef, isPlaying, play, pause, durationMs, width, height } =
    useBannerCanvas(config)
  const [copied, setCopied] = useState(false)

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

        {/* The live canvas above is a preview; this is the artifact that was
            actually rendered and stored, so it is what a README will show. */}
        {bannerUrl && (
          <figure className="mx-auto mt-3 w-full" style={{ maxWidth: width + 16 }}>
            <img
              src={bannerUrl}
              alt={`Saved banner for ${config.name || 'this profile'}`}
              className="cut-sm w-full border border-white/10"
              loading="lazy"
            />
            <figcaption className="mt-1 font-data text-[9px] tracking-[0.2em] text-white/55">
              SAVED · GIF
            </figcaption>
          </figure>
        )}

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

/**
 * Compact QR plate — sits in the identity block, top right.
 *
 * Deliberately smaller on a phone, where it shares the first row with the
 * avatar rather than taking a band of its own: the plate is the least urgent
 * thing above the fold, and a full-width one pushed the name off the screen.
 * The label and the button's own label go with it — the share strip copies the
 * same link, so what is left is the icon and the code itself.
 */
export function QrPlate({
  url,
  size = 'h-20 w-20 md:h-28 md:w-28',
  className = '',
}: {
  url: string
  size?: string
  className?: string
}) {
  const [copied, setCopied] = useState(false)

  return (
    <div className={`flex shrink-0 flex-col items-center gap-2 ${className}`}>
      <div className="cut edge p-px" style={{ '--accent': ACCENT.aqua } as React.CSSProperties}>
        <div className="cut well p-2 md:p-3">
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
          <Copy className="h-3 w-3" />
          <span className="hidden md:inline">{copied ? 'COPIED' : 'COPY LINK'}</span>
        </GhostButton>
      </div>
      <span className="hidden font-data text-[9px] tracking-wide text-white/55 md:inline">
        SCAN TO OPEN
      </span>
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
      <span className="mr-1 flex items-center gap-1.5 font-display text-[9px] tracking-[0.28em] text-white/55">
        <Signal className="h-3 w-3" />
        COMMS
      </span>
      {items.map((comm, index) => {
        const href = commHref(comm)
        const body = (
          <>
            <MarkIcon
              mark={commMark(comm)}
              className="h-3.5 w-3.5 opacity-70 transition group-hover:opacity-100"
            />
            <span className="font-data text-[11px] transition group-hover:text-white">
              {comm.handle}
            </span>
          </>
        )
        const style = { '--accent': ACCENT[commTone(comm, index)] } as React.CSSProperties
        const className = 'slab cut-sm group flex min-h-11 items-center gap-1.5 px-2.5 py-1.5 text-white/70'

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
