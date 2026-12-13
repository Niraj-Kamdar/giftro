import { type FontConfig, type FrameState, FONT_FAMILIES, hexToGlow } from './types'
import { type Painter } from './backgrounds'
import { MARKS, MARK_STROKE, MARK_VIEWBOX, type Mark } from './comms'

const MIN_PADDING = 40
const CURSOR_WIDTH = 2

/** Mark height relative to the font size, and the gap on each side of it. */
const MARK_SCALE = 1.05
const MARK_GAP = 0.34

/**
 * Path2D objects are cached because a frame is drawn up to twenty times a
 * second during preview and once per GIF frame during export; reparsing the
 * same path string every time is pure waste.
 *
 * Path2D does not exist in jsdom or node, so the cache is also the seam that
 * keeps this module importable in tests that never draw.
 */
const pathCache = new Map<string, { mark: Mark; paths: Path2D[] } | null>()

function markPaths(name: string): { mark: Mark; paths: Path2D[] } | null {
  const cached = pathCache.get(name)
  if (cached !== undefined) return cached

  const mark = MARKS[name as keyof typeof MARKS] as Mark | undefined
  let built: { mark: Mark; paths: Path2D[] } | null = null
  if (mark && typeof Path2D !== 'undefined') {
    built = { mark, paths: mark.paths.map((d) => new Path2D(d)) }
  }

  pathCache.set(name, built)
  return built
}

/**
 * Draws a brand mark with its left edge at `x`, vertically centred on `midY`.
 * Returns the width consumed, or 0 when there is nothing to draw — the caller
 * uses that to decide whether to leave a gap.
 */
export function drawMark(
  ctx: CanvasRenderingContext2D,
  name: string,
  x: number,
  midY: number,
  size: number,
  color: string,
): number {
  const built = markPaths(name)
  if (!built) return 0

  const scale = size / MARK_VIEWBOX

  ctx.save()
  ctx.translate(x, midY - size / 2)
  ctx.scale(scale, scale)
  // No shadow: the text carries a glow, and letting it bleed onto a mark this
  // small smears it. `save`/`restore` puts the glow back for the text after.
  ctx.shadowBlur = 0
  if (built.mark.mode === 'fill') {
    // Nonzero winding, which is what the packaged logos are authored for — it
    // is what knocks the bird out of the disc and the play arrow out of the
    // YouTube body.
    ctx.fillStyle = color
    for (const path of built.paths) ctx.fill(path)
  } else {
    ctx.strokeStyle = color
    ctx.lineWidth = MARK_STROKE
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const path of built.paths) ctx.stroke(path)
  }
  ctx.restore()

  return size
}

/** Left inset scales with the canvas so wide banners don't hug the edge. */
const padFor = (width: number) => Math.max(MIN_PADDING, Math.round(width * 0.08))

export interface RenderOptions {
  width: number
  height: number
  font: FontConfig
  /**
   * The cursor's colour. The background's own colours travel with the painter,
   * so this is the only one the text layer still needs.
   */
  accent: string
}

export function renderFrame(
  ctx: CanvasRenderingContext2D,
  frameState: FrameState,
  background: Painter | null,
  options: RenderOptions
) {
  const { width, height, font, accent } = options

  if (background) {
    background.paint(ctx)
  } else {
    // Fallback for a frame drawn before the painter exists.
    ctx.fillStyle = '#0a0a0a'
    ctx.fillRect(0, 0, width, height)
  }

  // Build font string - only include bold/italic when enabled
  const fontFamily = FONT_FAMILIES[font.family]
  const fontParts: string[] = []
  if (font.italic) fontParts.push('italic')
  if (font.bold) fontParts.push('bold')
  fontParts.push(`${font.size}px`)
  fontParts.push(fontFamily)
  ctx.font = fontParts.join(' ')
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'

  const PADDING = padFor(width)
  const text = frameState.text

  // Center text vertically
  const textY = height / 2

  // A social line carries a brand mark, which is why the animation types
  // ` 0xkniraj` rather than ` x.com/0xkniraj`. It is inserted at the point the
  // marked segment starts so it sits against the handle rather than at the head
  // of the line, and it takes real layout width from there on.
  const markSize = Math.round(font.size * MARK_SCALE)
  const markName = frameState.mark
  const drawable = markName !== null && markPaths(markName) !== null
  // Gap on both sides: the leading space of the typed segment is consumed to
  // make room, so without one on the left the glyph collides with the word
  // before it.
  const markGap = Math.round(font.size * MARK_GAP)
  const markWidth = drawable ? markSize + markGap * 2 : 0

  // The marked segment is typed with a leading space; the gap replaces it.
  const head = drawable ? text.slice(0, frameState.markAt) : text
  const tail = drawable ? text.slice(frameState.markAt).replace(/^ /, '') : ''

  const headWidth = ctx.measureText(head).width
  const tailWidth = tail ? ctx.measureText(tail).width : 0
  const textWidth = headWidth + markWidth + tailWidth
  const cursorX = PADDING + textWidth

  // Draw blur backdrop behind text for readability
  const backdropPadding = 12
  const backdropHeight = font.size + backdropPadding * 2
  const backdropY = textY - backdropHeight / 2
  const backdropWidth = Math.min(
    textWidth + backdropPadding * 2 + PADDING,
    width - PADDING + backdropPadding
  )

  // Rounded rectangle backdrop with frosted glass effect
  ctx.save()
  const radius = 8
  ctx.beginPath()
  ctx.roundRect(
    PADDING - backdropPadding,
    backdropY,
    Math.max(backdropWidth, width * 0.4),
    backdropHeight,
    radius
  )
  ctx.fillStyle = 'rgba(0, 0, 0, 0.6)'
  ctx.fill()

  // Add subtle border
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.restore()

  // Draw text with glow effect
  const glowColor = hexToGlow(font.color, 0.5)
  ctx.shadowColor = glowColor
  ctx.shadowBlur = 8

  ctx.fillStyle = font.color
  ctx.fillText(head, PADDING, textY)

  if (drawable && markName) {
    // The mark takes the text colour and no glow: it is a word in the line, not
    // decoration beside it, and a thin stroke under the text's shadow turns to
    // mush.
    drawMark(ctx, markName, PADDING + headWidth + markGap, textY, markSize, font.color)
    ctx.fillStyle = font.color
    ctx.fillText(tail, PADDING + headWidth + markWidth, textY)
  }

  // Reset shadow for cursor
  ctx.shadowBlur = 0

  // Draw cursor
  if (frameState.cursorVisible) {
    ctx.fillStyle = accent
    ctx.shadowColor = accent
    ctx.shadowBlur = 4
    ctx.fillRect(
      cursorX + 4,
      textY - font.size * 0.5,
      CURSOR_WIDTH,
      font.size
    )
    ctx.shadowBlur = 0
  }
}

export function renderTextOnly(
  ctx: CanvasRenderingContext2D,
  text: string,
  cursorVisible: boolean,
  options: RenderOptions
) {
  const { width, height, font, accent } = options
  const fontFamily = FONT_FAMILIES[font.family]

  // Clear
  ctx.clearRect(0, 0, width, height)

  // Build font string - only include bold/italic when enabled
  const fontParts: string[] = []
  if (font.italic) fontParts.push('italic')
  if (font.bold) fontParts.push('bold')
  fontParts.push(`${font.size}px`)
  fontParts.push(fontFamily)
  ctx.font = fontParts.join(' ')
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'

  const PADDING = padFor(width)
  const textWidth = ctx.measureText(text).width
  const cursorX = PADDING + textWidth
  const textY = height / 2

  // Draw text
  ctx.fillStyle = font.color
  ctx.fillText(text, PADDING, textY)

  // Draw cursor
  if (cursorVisible) {
    ctx.fillStyle = accent
    ctx.fillRect(
      cursorX + 4,
      textY - font.size * 0.5,
      CURSOR_WIDTH,
      font.size
    )
  }
}

/**
 * The drawing buffer the GIF encoder renders into.
 *
 * `OffscreenCanvas` where the browser has one: the export draws hundreds of
 * frames into this and only ever reads pixels back out of it, so it never
 * needs to be in the document. The DOM canvas stays as the fallback (and is
 * what jsdom gives the tests), and the context is typed as the 2D context the
 * renderer already speaks so callers do not have to know which one they got.
 */
export function createOffscreenCanvas(width: number, height: number): {
  canvas: HTMLCanvasElement | OffscreenCanvas
  ctx: CanvasRenderingContext2D
} {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d')
    if (ctx) return { canvas, ctx: ctx as unknown as CanvasRenderingContext2D }
  }

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')

  if (!ctx) {
    throw new Error('Failed to create canvas context')
  }

  return { canvas, ctx }
}
