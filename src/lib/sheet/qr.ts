// Which modules of a QR get drawn, and which are drawn by hand.
//
// Split out of `FancyQR` for the same reason as the portrait: the visiting card
// draws the same code onto a canvas. The styling is not shared — a screen draws
// it in the palette's gradient, print draws it dark-on-light so a cheap scanner
// will take it — but the geometry has to be.

import QRCode from 'qrcode'

/** Side of a finder eye, in modules. Fixed by the QR spec. */
export const QR_EYE = 7

export type QrLayout = {
  /** Modules per side. */
  count: number
  /** `[row, col]` of every module a renderer should draw as a dot. */
  dots: [number, number][]
  /** Half-width, in modules, of the square punched out for the mark. */
  hole: number
}

/**
 * Encoded at error-correction H, which is what pays for the punched-out centre
 * and the three eyes being redrawn as outlines. The dots list excludes both, so
 * a renderer only has to draw what it is handed plus the shapes it knows about.
 */
export function qrLayout(text: string): QrLayout {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'H' })
  const count = qr.modules.size
  const data = qr.modules.data

  const inEye = (r: number, c: number) =>
    (r < QR_EYE && c < QR_EYE) ||
    (r < QR_EYE && c >= count - QR_EYE) ||
    (r >= count - QR_EYE && c < QR_EYE)

  const mid = (count - 1) / 2
  const hole = Math.max(2, Math.round(count * 0.11))
  const inHole = (r: number, c: number) =>
    Math.abs(r - mid) <= hole && Math.abs(c - mid) <= hole

  const dots: [number, number][] = []
  for (let r = 0; r < count; r += 1) {
    for (let c = 0; c < count; c += 1) {
      if (data[r * count + c] && !inEye(r, c) && !inHole(r, c)) dots.push([r, c])
    }
  }

  return { count, dots, hole }
}
