// Every comm on one page: its logo, the sizes it actually renders at, the URL
// its handle turns into, and the same glyph drawn through the canvas path that
// becomes a GIF.
//
// It exists because a broken mark used to be invisible until someone opened a
// profile that happened to use that network. Here the whole table is on screen
// at once, so a logo that is wrong, missing or unreadable at 14px is obvious.

import { useEffect, useRef } from 'react'
import { COMMS, MARK_VIEWBOX, type CommSpec } from '../../lib/comms'
import { drawMark } from '../../lib/canvasRenderer'
import { commHref } from '../../lib/comms'
import { ACCENT, type AccentName } from '../sheet/ui'
import { MarkIcon } from '../icons'

/** Size the comms rail draws a mark at — the one that exposes a bad outline. */
const RAIL_PX = 14
const BIG_PX = 40

/**
 * The canvas column, drawn with `drawMark` itself rather than a copy of it, so
 * a mark that survives in SVG but not in the export cannot hide here.
 */
function CanvasMark({ name, color }: { name: string; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return

    const dpr = window.devicePixelRatio || 1
    canvas.width = BIG_PX * dpr
    canvas.height = BIG_PX * dpr

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.scale(dpr, dpr)
    ctx.clearRect(0, 0, BIG_PX, BIG_PX)
    drawMark(ctx, name, 0, BIG_PX / 2, BIG_PX, color)
  }, [name, color])

  return <canvas ref={ref} style={{ width: BIG_PX, height: BIG_PX }} />
}

function Row({ spec }: { spec: CommSpec }) {
  const color = ACCENT[spec.tone as AccentName] ?? ACCENT.steel
  const href = commHref({ label: spec.label, handle: spec.placeholder })

  return (
    <tr className="border-t border-white/8">
      <td className="px-3 py-3 font-display text-[11px] tracking-[0.2em] text-white/85">
        {spec.label}
      </td>
      <td className="px-3 py-3">
        <MarkIcon mark={spec.mark} style={{ width: BIG_PX, height: BIG_PX, color }} />
      </td>
      <td className="px-3 py-3">
        <CanvasMark name={spec.mark.name} color={color} />
      </td>
      <td className="px-3 py-3">
        <MarkIcon mark={spec.mark} style={{ width: RAIL_PX, height: RAIL_PX, color }} />
      </td>
      <td className="px-3 py-3 font-data text-[10px] text-white/45">
        {spec.mark.name}
        <span className="ml-2 text-white/25">{spec.mark.mode}</span>
      </td>
      <td className="px-3 py-3 font-data text-[10px] text-white/45">
        {href ?? <span className="text-white/25">not addressable — renders as text</span>}
      </td>
    </tr>
  )
}

export function CommsGallery() {
  return (
    <main className="mx-auto max-w-5xl px-6 py-12">
      <h1 className="font-display text-lg font-bold tracking-[0.28em] text-white">COMMS</h1>
      <p className="mt-2 max-w-2xl font-data text-[11px] leading-relaxed text-white/45">
        Every row of <code className="text-white/70">src/lib/comms.ts</code>, in the order the
        identity form offers them. SVG is what the sheet draws; CANVAS is what the GIF encoder
        draws, through the same function. They should be indistinguishable. RAIL is{' '}
        {RAIL_PX}px, the size the comms rail uses — a logo that only works large fails here first.
      </p>

      <div className="mt-8 overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="font-display text-[9px] tracking-[0.22em] text-white/35">
              <th className="px-3 pb-2">LABEL</th>
              <th className="px-3 pb-2">SVG</th>
              <th className="px-3 pb-2">CANVAS</th>
              <th className="px-3 pb-2">RAIL</th>
              <th className="px-3 pb-2">MARK</th>
              <th className="px-3 pb-2">PLACEHOLDER URL</th>
            </tr>
          </thead>
          <tbody>
            {COMMS.map((spec) => (
              <Row key={spec.label} spec={spec} />
            ))}
          </tbody>
        </table>
      </div>

      <p className="mt-8 font-data text-[10px] text-white/30">
        {COMMS.length} comms · viewBox {MARK_VIEWBOX}
      </p>
    </main>
  )
}
