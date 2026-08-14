// The visiting card, drawn.
//
// One routine paints both the on-screen preview and the page that goes into the
// PDF, so what you download is what you approved. Everything is laid out in
// PostScript points against a 3.5×2in box and the canvas is scaled up to print
// resolution, which is why the numbers below look like millimetres rather than
// pixels — they are the real card.
//
// The two faces divide the way a printed card does: the front is who you are,
// the back is how to get to the sheet. The back's QR is the exception to the
// palette — it is drawn dark on a light plate, because a printed code exists to
// be scanned and inverted codes are what cheap readers fail on.

import { drawMark } from '../canvasRenderer'
import { commMark } from '../comms'
import type { Profile } from '../db/profile'
import { ART_GRID, glyphArt } from '../sheet/art'
import { qrLayout, QR_EYE } from '../sheet/qr'
import { avatarSeed, profileUrl, type Progression } from '../sheet/view'

/** 3.5in × 2in in points — the size every print shop cuts to. */
export const CARD = { width: 252, height: 144 } as const

/** Print resolution. The canvas and the PDF image both carry this many pixels. */
export const CARD_DPI = 300

export const CARD_PX = {
  width: Math.round((CARD.width * CARD_DPI) / 72),
  height: Math.round((CARD.height * CARD_DPI) / 72),
} as const

export type CardFace = 'front' | 'back'

export type CardData = {
  displayName: string
  title: string
  bio: string
  handle: string
  /** `giftro.dev/handle` — what the QR encodes, with the scheme added. */
  url: string
  level: number
  totalXp: number
  seed: number
  comms: readonly { label: string; handle: string }[]
}

const INK = '#05050b'
const PAPER = '#f4f4f8'
const AQUA = '#00f5d4'
const SKY = '#00bbf9'
const LAVENDER = '#9b5de5'
const PINK = '#f15bb5'

const DISPLAY = 'Chakra Petch'
const DATA = 'JetBrains Mono'

/** Handles beyond this do not fit the front, and the QR carries all of them. */
const CARD_COMMS = 4

/**
 * Canvas text falls back to the system sans the instant a face is not resolved
 * yet, and there is no repaint when it arrives — so both faces are loaded
 * before the first draw rather than after it.
 */
export async function loadCardFonts(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return
  await Promise.all([
    document.fonts.load(`700 15px "${DISPLAY}"`),
    document.fonts.load(`500 15px "${DISPLAY}"`),
    document.fonts.load(`400 7px "${DATA}"`),
  ])
}

export function cardFromProfile(profile: Profile, progression: Progression): CardData {
  return {
    displayName: profile.displayName,
    title: profile.title ?? '',
    bio: profile.bio ?? '',
    handle: profile.handle,
    url: profileUrl(profile.handle),
    level: progression.level,
    totalXp: progression.totalXp,
    // The same fallback the portrait on the sheet uses, so the card wears the
    // face the profile already has rather than a second one.
    seed: avatarSeed(profile),
    comms: profile.comms,
  }
}

/* ── Drawing helpers ────────────────────────────────────────────────────── */

const display = (size: number, weight = 700) => `${weight} ${size}px "${DISPLAY}", sans-serif`
const data = (size: number, weight = 400) => `${weight} ${size}px "${DATA}", monospace`

/** Truncates to fit, with an ellipsis, so a long name cannot run off the card. */
function fit(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text

  let cut = text
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) {
    cut = cut.slice(0, -1)
  }
  return `${cut.trimEnd()}…`
}

/** Greedy wrap. The last line is truncated rather than dropped mid-sentence. */
function wrap(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []

  const lines: string[] = []
  let line = ''

  for (const word of words) {
    const next = line ? `${line} ${word}` : word
    if (ctx.measureText(next).width <= maxWidth || !line) {
      line = next
      continue
    }
    lines.push(line)
    line = word
    if (lines.length === maxLines) break
  }

  if (lines.length < maxLines && line) lines.push(line)
  return lines.slice(0, maxLines).map((entry, index) =>
    index === maxLines - 1 ? fit(ctx, entry, maxWidth) : entry,
  )
}

/** The `.cut` notch, as a path: corners bitten off top-left and bottom-right. */
function notched(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  bite: number,
) {
  ctx.beginPath()
  ctx.moveTo(x + bite, y)
  ctx.lineTo(x + w, y)
  ctx.lineTo(x + w, y + h - bite)
  ctx.lineTo(x + w - bite, y + h)
  ctx.lineTo(x, y + h)
  ctx.lineTo(x, y + bite)
  ctx.closePath()
}

/** Matches the `.hex` clip-path the avatar uses, so the face keeps its frame. */
function hexPath(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const points: [number, number][] = [
    [0.5, 0],
    [0.93, 0.25],
    [0.93, 0.75],
    [0.5, 1],
    [0.07, 0.75],
    [0.07, 0.25],
  ]
  ctx.beginPath()
  points.forEach(([px, py], index) => {
    const cx = x + px * size
    const cy = y + py * size
    if (index === 0) ctx.moveTo(cx, cy)
    else ctx.lineTo(cx, cy)
  })
  ctx.closePath()
}

/** Ground, grid and corner ticks — the sheet's chrome, on card stock. */
function drawGround(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = INK
  ctx.fillRect(0, 0, CARD.width, CARD.height)

  const wash = ctx.createRadialGradient(30, 0, 0, 30, 0, CARD.width * 0.9)
  wash.addColorStop(0, 'rgba(155,93,229,0.22)')
  wash.addColorStop(1, 'rgba(155,93,229,0)')
  ctx.fillStyle = wash
  ctx.fillRect(0, 0, CARD.width, CARD.height)

  ctx.strokeStyle = 'rgba(255,255,255,0.045)'
  ctx.lineWidth = 0.4
  ctx.beginPath()
  for (let x = 12; x < CARD.width; x += 12) {
    ctx.moveTo(x, 0)
    ctx.lineTo(x, CARD.height)
  }
  for (let y = 12; y < CARD.height; y += 12) {
    ctx.moveTo(0, y)
    ctx.lineTo(CARD.width, y)
  }
  ctx.stroke()

  // Left edge: the level gradient, as the sheet wears it.
  const edge = ctx.createLinearGradient(0, 0, 0, CARD.height)
  edge.addColorStop(0, AQUA)
  edge.addColorStop(0.55, SKY)
  edge.addColorStop(1, LAVENDER)
  ctx.fillStyle = edge
  ctx.fillRect(0, 0, 2.5, CARD.height)

  ctx.strokeStyle = 'rgba(255,255,255,0.22)'
  ctx.lineWidth = 0.7
  const tick = 6
  const corners: [number, number, number, number][] = [
    [8, 8, 1, 1],
    [CARD.width - 8, 8, -1, 1],
    [8, CARD.height - 8, 1, -1],
    [CARD.width - 8, CARD.height - 8, -1, -1],
  ]
  ctx.beginPath()
  for (const [x, y, dx, dy] of corners) {
    ctx.moveTo(x + dx * tick, y)
    ctx.lineTo(x, y)
    ctx.lineTo(x, y + dy * tick)
  }
  ctx.stroke()
}

function drawPortrait(ctx: CanvasRenderingContext2D, seed: number, x: number, y: number, size: number) {
  const art = glyphArt(seed, 9)
  const scale = size / ART_GRID

  ctx.save()
  hexPath(ctx, x, y, size)
  ctx.clip()

  // Centre and radius copied off the SVG portrait's `radialGradient`, whose
  // radius defaults to half the box. Painting it any wider washes the whole
  // face in one colour and the two portraits stop being the same picture.
  const wash = ctx.createRadialGradient(
    x + size * 0.35,
    y + size * 0.25,
    0,
    x + size * 0.35,
    y + size * 0.25,
    size * 0.5,
  )
  wash.addColorStop(0, art.background)
  wash.addColorStop(1, '#07060c')
  ctx.globalAlpha = 1
  ctx.fillStyle = '#07060c'
  ctx.fillRect(x, y, size, size)
  ctx.globalAlpha = 0.42
  ctx.fillStyle = wash
  ctx.fillRect(x, y, size, size)
  ctx.globalAlpha = 1

  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  for (const shape of art.shapes) {
    ctx.globalAlpha = shape.opacity
    if (shape.kind === 'circle') {
      ctx.fillStyle = shape.color
      ctx.beginPath()
      ctx.arc(shape.x, shape.y, shape.size / 2, 0, Math.PI * 2)
      ctx.fill()
    } else if (shape.kind === 'square') {
      ctx.save()
      ctx.translate(shape.x, shape.y)
      ctx.rotate((shape.rotation * Math.PI) / 180)
      ctx.strokeStyle = shape.color
      ctx.lineWidth = 1.5
      ctx.strokeRect(-shape.size / 2, -shape.size / 2, shape.size, shape.size)
      ctx.restore()
    } else {
      ctx.fillStyle = shape.color
      ctx.beginPath()
      ctx.moveTo(shape.x, shape.y - shape.size / 2)
      ctx.lineTo(shape.x + shape.size / 2, shape.y + shape.size / 2)
      ctx.lineTo(shape.x - shape.size / 2, shape.y + shape.size / 2)
      ctx.closePath()
      ctx.fill()
    }
  }
  ctx.restore()
  ctx.restore()

  hexPath(ctx, x, y, size)
  ctx.strokeStyle = 'rgba(0,245,212,0.55)'
  ctx.lineWidth = 0.8
  ctx.stroke()
}

/** The wordmark row both faces open with. */
function drawHeader(ctx: CanvasRenderingContext2D, right: string) {
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  ctx.font = display(6.5, 700)
  ctx.fillStyle = LAVENDER
  ctx.letterSpacing = '2px'
  ctx.fillText('GIFTRO', 14, 21)
  ctx.letterSpacing = '0px'

  ctx.textAlign = 'right'
  ctx.font = data(6.5)
  ctx.fillStyle = 'rgba(255,255,255,0.5)'
  ctx.fillText(right, CARD.width - 14, 21)
  ctx.textAlign = 'left'
}

function drawFront(ctx: CanvasRenderingContext2D, card: CardData) {
  drawGround(ctx)
  drawHeader(ctx, card.url)

  const portraitSize = 52
  const portraitX = 16
  const portraitY = 44
  drawPortrait(ctx, card.seed, portraitX, portraitY, portraitSize)

  // LVL plate, under the portrait, exactly where the avatar wears it.
  const plateW = 40
  const plateX = portraitX + (portraitSize - plateW) / 2
  const plateY = portraitY + portraitSize + 2
  notched(ctx, plateX, plateY, plateW, 11, 3)
  ctx.fillStyle = 'rgba(255,255,255,0.06)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,255,255,0.28)'
  ctx.lineWidth = 0.5
  ctx.stroke()
  ctx.font = display(7, 700)
  ctx.fillStyle = '#ffffff'
  ctx.textAlign = 'center'
  ctx.letterSpacing = '1px'
  ctx.fillText(`LVL ${card.level}`, plateX + plateW / 2, plateY + 7.8)
  ctx.letterSpacing = '0px'
  ctx.textAlign = 'left'

  const textX = 84
  const textW = CARD.width - textX - 14

  ctx.font = display(15, 700)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(fit(ctx, card.displayName.toUpperCase(), textW), textX, 60)

  let cursor = 60
  if (card.title) {
    ctx.font = data(6.6, 500)
    ctx.fillStyle = AQUA
    ctx.letterSpacing = '1.2px'
    cursor += 13
    ctx.fillText(fit(ctx, card.title.toUpperCase(), textW), textX, cursor)
    ctx.letterSpacing = '0px'
  }

  if (card.bio) {
    ctx.font = data(6.2)
    ctx.fillStyle = 'rgba(255,255,255,0.55)'
    for (const line of wrap(ctx, card.bio, textW, 2)) {
      cursor += 9
      ctx.fillText(line, textX, cursor)
    }
  }

  const comms = card.comms.filter((comm) => comm.handle.trim()).slice(0, CARD_COMMS)
  if (comms.length > 0) {
    const ruleY = 106
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'
    ctx.lineWidth = 0.5
    ctx.beginPath()
    ctx.moveTo(textX, ruleY)
    ctx.lineTo(CARD.width - 14, ruleY)
    ctx.stroke()

    const columnW = textW / 2
    const tones = [AQUA, SKY, LAVENDER, PINK]
    comms.forEach((comm, index) => {
      const x = textX + (index % 2) * columnW
      const y = ruleY + 14 + Math.floor(index / 2) * 12
      const mark = commMark(comm)
      drawMark(ctx, mark.name, x, y - 2.2, 7, tones[index % tones.length])
      ctx.font = data(6.2)
      ctx.fillStyle = 'rgba(255,255,255,0.72)'
      ctx.fillText(fit(ctx, comm.handle.trim(), columnW - 13), x + 9.5, y)
    })
  }
}

/**
 * The QR, dark on a light plate. Everything else on the card is neon on black;
 * this is not, because a printed code is read by whatever phone is nearest and
 * an inverted one is a coin flip on older readers.
 */
function drawQr(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number) {
  const { count, dots } = qrLayout(text)
  const unit = size / count
  const dot = unit * 0.44

  ctx.fillStyle = INK
  for (const [row, column] of dots) {
    ctx.beginPath()
    ctx.arc(x + (column + 0.5) * unit, y + (row + 0.5) * unit, dot, 0, Math.PI * 2)
    ctx.fill()
  }

  const eye = (row: number, column: number) => {
    const ex = x + column * unit
    const ey = y + row * unit
    ctx.strokeStyle = INK
    ctx.lineWidth = unit
    ctx.strokeRect(ex + unit * 0.5, ey + unit * 0.5, unit * 6, unit * 6)
    ctx.fillStyle = INK
    ctx.fillRect(ex + unit * 2, ey + unit * 2, unit * 3, unit * 3)
  }
  eye(0, 0)
  eye(0, count - QR_EYE)
  eye(count - QR_EYE, 0)

  // The hex mark in the punched-out centre, which ECC-H pays for.
  const mid = { x: x + size / 2, y: y + size / 2 }
  const r = unit * 3.2
  const hex: [number, number][] = [
    [0, -r],
    [r * 0.87, -r * 0.5],
    [r * 0.87, r * 0.5],
    [0, r],
    [-r * 0.87, r * 0.5],
    [-r * 0.87, -r * 0.5],
  ]
  ctx.beginPath()
  hex.forEach(([hx, hy], index) => {
    if (index === 0) ctx.moveTo(mid.x + hx, mid.y + hy)
    else ctx.lineTo(mid.x + hx, mid.y + hy)
  })
  ctx.closePath()
  ctx.fillStyle = INK
  ctx.fill()
  ctx.strokeStyle = LAVENDER
  ctx.lineWidth = unit * 0.5
  ctx.stroke()
}

function drawBack(ctx: CanvasRenderingContext2D, card: CardData) {
  drawGround(ctx)
  drawHeader(ctx, `LVL ${card.level} · ${card.totalXp.toLocaleString()} XP`)

  const plate = 84
  const plateX = (CARD.width - plate) / 2
  const plateY = 28

  notched(ctx, plateX, plateY, plate, plate, 8)
  ctx.fillStyle = PAPER
  ctx.fill()

  drawQr(ctx, `https://${card.url}`, plateX + 7, plateY + 7, plate - 14)

  ctx.textAlign = 'center'
  ctx.font = display(9, 700)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(card.url, CARD.width / 2, plateY + plate + 16)

  ctx.font = data(5.4)
  ctx.fillStyle = 'rgba(255,255,255,0.42)'
  ctx.letterSpacing = '1.6px'
  ctx.fillText('SCAN TO OPEN THE SHEET', CARD.width / 2, plateY + plate + 27)
  ctx.letterSpacing = '0px'
  ctx.textAlign = 'left'
}

/**
 * Paints one face at print resolution. The canvas must already be `CARD_PX`
 * big; everything inside works in points and this is where the scale happens.
 */
export function renderCard(canvas: HTMLCanvasElement, card: CardData, face: CardFace) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.scale(canvas.width / CARD.width, canvas.height / CARD.height)

  if (face === 'front') drawFront(ctx, card)
  else drawBack(ctx, card)

  ctx.restore()
}
