// The procedural portrait, as data.
//
// It used to be built inside the `GlyphArt` component, which was fine while the
// portrait only ever became SVG. The visiting card draws the same face onto a
// canvas, and a canvas cannot render JSX — so the shapes are computed here and
// each renderer paints them its own way.
//
// The generator is a seeded PRNG, so the same profile draws the same face on
// every machine and in every renderer. Changing the order of the `r()` calls
// below repaints every portrait on the site; treat it as fixed.

/** Both renderers lay the shapes out on this square and scale it themselves. */
export const ART_GRID = 100

const ART_PALETTE = ['#00f5d4', '#00bbf9', '#9b5de5', '#f15bb5', '#fee440']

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

export type GlyphShape = {
  kind: 'circle' | 'square' | 'triangle'
  x: number
  y: number
  /** Width and height of the shape's box; a circle takes half of it as radius. */
  size: number
  color: string
  opacity: number
  /** Squares only. Degrees, about the shape's own centre. */
  rotation: number
}

export type GlyphArtSpec = {
  /** Centre colour of the radial wash behind the shapes. */
  background: string
  shapes: GlyphShape[]
}

export function glyphArt(seed: number, count = 7): GlyphArtSpec {
  const r = rng(seed)
  const background = ART_PALETTE[(r() * ART_PALETTE.length) | 0]
  const shapes: GlyphShape[] = []

  for (let i = 0; i < count; i += 1) {
    const kind = r()
    const color = ART_PALETTE[(r() * ART_PALETTE.length) | 0]
    const x = 12 + r() * 76
    const y = 12 + r() * 76
    const size = 8 + r() * 30
    const opacity = 0.25 + r() * 0.55

    if (kind < 0.34) {
      shapes.push({ kind: 'circle', x, y, size, color, opacity, rotation: 0 })
    } else if (kind < 0.67) {
      // The rotation draws after the opacity, which is the order the JSX this
      // came from evaluated its attributes in. Moving it changes every face.
      shapes.push({ kind: 'square', x, y, size, color, opacity, rotation: r() * 90 })
    } else {
      shapes.push({ kind: 'triangle', x, y, size, color, opacity: opacity * 0.8, rotation: 0 })
    }
  }

  return { background, shapes }
}
