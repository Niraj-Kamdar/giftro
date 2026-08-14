// The ID card, drawn.
//
// One routine paints both the on-screen preview and the page that goes into the
// PDF, so what you download is what you approved. Everything is laid out in
// PostScript points against a 3.5×2in box and the canvas is scaled up to print
// resolution, which is why the numbers below look like millimetres rather than
// pixels — they are the real card.
//
// The two faces divide the way a printed card does: the front is who you are
// and how to reach you, the back is how to get to the sheet. Nothing that moves
// is printed on it — no level, no XP — because a card is stamped once and the
// numbers on a sheet change every time a quest lands.

import { drawMark } from '../canvasRenderer'
import { commMark, commSpec } from '../comms'
import type { Profile } from '../db/profile'
import { ART_GRID, glyphArt } from '../sheet/art'
import { qrLayout, QR_EYE } from '../sheet/qr'
import { avatarSeed, pinnedComms, profileUrl } from '../sheet/view'

/** 3.5in × 2in in points — the size every print shop cuts to. */
export const CARD = { width: 252, height: 144 } as const

/** Print resolution. The canvas and the PDF image both carry this many pixels. */
export const CARD_DPI = 300

export const CARD_PX = {
  width: Math.round((CARD.width * CARD_DPI) / 72),
  height: Math.round((CARD.height * CARD_DPI) / 72),
} as const

/** Quiet edge. Print shops cut to within a point or so of it. */
const MARGIN = 16

export type CardFace = 'front' | 'back'

export type CardCommRow = { label: string; handle: string }

export type CardData = {
  displayName: string
  title: string
  bio: string
  handle: string
  /** `giftro.dev/handle` — what the QR encodes, with the scheme added. */
  url: string
  seed: number
  /**
   * Lifted out of `comms` and given the header's full width. An address is the
   * one handle on a card that is routinely longer than half of it, and in the
   * two-column grid below it was the one that got cut.
   */
  email: string
  /** Already narrowed to what the owner pinned; see `pinnedComms`. */
  comms: readonly CardCommRow[]
}

const INK = '#05050b'
const PAPER = '#f4f4f8'
const AQUA = '#00f5d4'
const SKY = '#00bbf9'
const LAVENDER = '#9b5de5'
const PINK = '#f15bb5'

const DISPLAY = 'Chakra Petch'
const DATA = 'JetBrains Mono'

/** The original Giftro mark, drawn from the same file the favicon uses. */
const LOGO_SRC = '/vp.svg'

let logo: HTMLImageElement | null = null

/**
 * Canvas text falls back to the system sans the instant a face is not resolved
 * yet, and an SVG drawn before it has loaded is drawn as nothing — neither
 * repaints on arrival. So both are awaited before the first draw rather than
 * after it, and the preview redraws once this resolves.
 */
export async function loadCardAssets(): Promise<void> {
  if (typeof document === 'undefined') return

  await Promise.all([
    document.fonts?.load(`700 15px "${DISPLAY}"`),
    document.fonts?.load(`500 15px "${DISPLAY}"`),
    document.fonts?.load(`400 7px "${DATA}"`),
    loadLogo(),
  ])
}

async function loadLogo(): Promise<void> {
  if (logo || typeof Image === 'undefined') return

  const image = new Image()
  image.src = LOGO_SRC
  // A missing logo must not take the card down with it — everything else on
  // the face is drawn from data this module already holds.
  await image.decode().catch(() => undefined)
  if (image.naturalWidth > 0) logo = image
}

export function cardFromProfile(profile: Profile): CardData {
  const mail = profile.comms.find(
    (comm) => commSpec(comm.label)?.label === 'MAIL' && comm.handle.trim(),
  )

  return {
    displayName: profile.displayName,
    title: profile.title ?? '',
    bio: profile.bio ?? '',
    handle: profile.handle,
    url: profileUrl(profile.handle),
    // The same fallback the portrait on the sheet uses, so the card wears the
    // face the profile already has rather than a second one.
    seed: avatarSeed(profile),
    email: mail?.handle.trim() ?? '',
    // The address has its own line above; leaving it in the grid as well would
    // spend a column on a repeat.
    comms: pinnedComms(profile.comms).filter((comm) => comm !== mail),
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

/**
 * Sets the largest of `sizes` that fits, and returns the text — ellipsised only
 * if even the smallest one does not.
 *
 * Handles are up to 64 characters, so the URL under the scan code is the one
 * string on the card that has to shrink rather than truncate: half of a URL
 * printed on paper is no URL at all.
 */
function fitFont(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  font: (size: number) => string,
  sizes: readonly number[],
): string {
  for (const size of sizes) {
    ctx.font = font(size)
    if (ctx.measureText(text).width <= maxWidth) return text
  }
  return fit(ctx, text, maxWidth)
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

/**
 * The wordmark row both faces open with: the logo, GIFTRO, and one line of
 * whatever that face wants on the right.
 *
 * Returns nothing — the right-hand text is measured against the space the
 * wordmark actually took, so a long address shortens instead of running into it.
 */
function drawHeader(ctx: CanvasRenderingContext2D, right: string) {
  const baseline = 21
  const mark = 9

  if (logo) ctx.drawImage(logo, MARGIN, baseline - mark + 1, mark, mark)

  const textX = logo ? MARGIN + mark + 4 : MARGIN
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  ctx.font = display(6.5, 700)
  ctx.fillStyle = LAVENDER
  ctx.letterSpacing = '2px'
  ctx.fillText('GIFTRO', textX, baseline)
  const wordmark = ctx.measureText('GIFTRO').width
  ctx.letterSpacing = '0px'

  if (right) {
    ctx.textAlign = 'right'
    ctx.font = data(6.5)
    ctx.fillStyle = 'rgba(255,255,255,0.5)'
    ctx.fillText(
      fit(ctx, right, CARD.width - MARGIN - (textX + wordmark + 10)),
      CARD.width - MARGIN,
      baseline,
    )
    ctx.textAlign = 'left'
  }
}

function drawFront(ctx: CanvasRenderingContext2D, card: CardData) {
  drawGround(ctx)
  // The address goes up here, where it has the width it needs. With no address
  // to print, the URL takes the slot rather than leaving the row half empty.
  drawHeader(ctx, card.email || card.url)

  const portraitSize = 54
  drawPortrait(ctx, card.seed, MARGIN, 30, portraitSize)

  const textX = MARGIN + portraitSize + 14
  const textW = CARD.width - MARGIN - textX

  ctx.font = display(15, 700)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(fit(ctx, card.displayName.toUpperCase(), textW), textX, 48)

  let cursor = 48
  if (card.title) {
    ctx.font = data(6.6, 500)
    ctx.fillStyle = AQUA
    ctx.letterSpacing = '1.2px'
    cursor += 12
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

  if (card.comms.length === 0) return

  // The comms band runs the full width, starting under the portrait rather than
  // under the name: indenting it to the text column halved every handle, which
  // is what was cutting them off. Bottom-anchored, so two handles sit at the
  // foot of the card instead of leaving a hole beneath them.
  const rows = Math.ceil(card.comms.length / 2)
  const columnW = (CARD.width - MARGIN * 2) / 2
  const lastRow = CARD.height - 12
  const firstRow = lastRow - (rows - 1) * 12
  const ruleY = firstRow - 12

  ctx.strokeStyle = 'rgba(255,255,255,0.12)'
  ctx.lineWidth = 0.5
  ctx.beginPath()
  ctx.moveTo(MARGIN, ruleY)
  ctx.lineTo(CARD.width - MARGIN, ruleY)
  ctx.stroke()

  const tones = [AQUA, SKY, LAVENDER, PINK]
  card.comms.forEach((comm, index) => {
    const x = MARGIN + (index % 2) * columnW
    const y = firstRow + Math.floor(index / 2) * 12
    drawMark(ctx, commMark(comm).name, x, y - 2.2, 7, tones[index % tones.length])
    ctx.font = data(6.2)
    ctx.fillStyle = 'rgba(255,255,255,0.72)'
    ctx.fillText(fit(ctx, comm.handle.trim(), columnW - 16), x + 9.5, y)
  })
}

/**
 * Print-safe versions of the sheet's QR gradient.
 *
 * The screen draws the code in the palette at full strength on black. On paper
 * it is dark modules on a light plate, because that is the polarity every
 * scanner agrees on — so the same four stops are taken down to where each one
 * clears 5:1 against the plate. It reads as the sheet's code, and it scans off
 * a cheap phone camera under bad light, which is the only place it will ever be.
 */
const QR_STOPS = ['#00806b', '#005f9e', '#5b32a0', '#a92f7f'] as const

function drawQr(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number) {
  const { count, dots } = qrLayout(text)
  const unit = size / count
  const dot = unit * 0.44

  const ink = ctx.createLinearGradient(x, y, x + size, y + size)
  QR_STOPS.forEach((stop, index) => ink.addColorStop(index / (QR_STOPS.length - 1), stop))

  ctx.fillStyle = ink
  for (const [row, column] of dots) {
    ctx.beginPath()
    ctx.arc(x + (column + 0.5) * unit, y + (row + 0.5) * unit, dot, 0, Math.PI * 2)
    ctx.fill()
  }

  // Rounded eyes, as on the sheet. The corner radius is well inside what the
  // spec's tolerance for a finder pattern allows.
  const eye = (row: number, column: number) => {
    const ex = x + column * unit + unit * 0.5
    const ey = y + row * unit + unit * 0.5
    ctx.strokeStyle = ink
    ctx.lineWidth = unit
    ctx.beginPath()
    ctx.roundRect(ex, ey, unit * 6, unit * 6, unit * 2)
    ctx.stroke()
    ctx.fillStyle = ink
    ctx.beginPath()
    ctx.roundRect(ex + unit * 1.5, ey + unit * 1.5, unit * 3, unit * 3, unit)
    ctx.fill()
  }
  eye(0, 0)
  eye(0, count - QR_EYE)
  eye(count - QR_EYE, 0)

  // The mark in the punched-out centre, which ECC-H pays for.
  const mid = { x: x + size / 2, y: y + size / 2 }
  const hex = (r: number) => {
    const points: [number, number][] = [
      [0, -r],
      [r * 0.87, -r * 0.5],
      [r * 0.87, r * 0.5],
      [0, r],
      [-r * 0.87, r * 0.5],
      [-r * 0.87, -r * 0.5],
    ]
    ctx.beginPath()
    points.forEach(([hx, hy], index) => {
      if (index === 0) ctx.moveTo(mid.x + hx, mid.y + hy)
      else ctx.lineTo(mid.x + hx, mid.y + hy)
    })
    ctx.closePath()
  }

  hex(unit * 3.4)
  ctx.fillStyle = PAPER
  ctx.fill()
  ctx.strokeStyle = ink
  ctx.lineWidth = unit * 0.55
  ctx.stroke()

  hex(unit * 1.9)
  ctx.fillStyle = ink
  ctx.fill()
}

function drawBack(ctx: CanvasRenderingContext2D, card: CardData) {
  drawGround(ctx)
  drawHeader(ctx, card.displayName.toUpperCase())

  const plate = 84
  const plateX = (CARD.width - plate) / 2
  const plateY = 28

  notched(ctx, plateX, plateY, plate, plate, 8)
  ctx.fillStyle = PAPER
  ctx.fill()

  drawQr(ctx, `https://${card.url}`, plateX + 7, plateY + 7, plate - 14)

  ctx.textAlign = 'center'
  ctx.fillStyle = '#ffffff'
  const url = fitFont(ctx, card.url, CARD.width - MARGIN * 2, (size) => display(size, 700), [9, 8, 7])
  ctx.fillText(url, CARD.width / 2, plateY + plate + 16)

  ctx.font = data(5.4)
  ctx.fillStyle = 'rgba(255,255,255,0.42)'
  ctx.letterSpacing = '1.6px'
  ctx.fillText('SCAN TO VISIT THE PROFILE', CARD.width / 2, plateY + plate + 27)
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
