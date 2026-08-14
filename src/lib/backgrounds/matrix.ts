import { fade, knob, pick, type Options, type Painter, type Style } from './types'

const GLYPHS = 'アイウエオカキクケコサシスセソタチツテトナニヌネノ0123456789ABCDEF'

interface Column {
  x: number
  y: number
  speed: number
  length: number
  opacity: number
  color: string
  glyphs: string[]
}

const glyph = () => GLYPHS[Math.floor(Math.random() * GLYPHS.length)]

export const matrix: Style = {
  label: 'MATRIX',

  create(options: Options): Painter {
    const { width, height, colors, backdrop } = options
    const cell = Math.round(knob(options.scale, 8, 22))
    const fall = knob(options.speed, 0, 6)
    // Density thins the field by leaving columns out rather than by narrowing
    // the glyphs, so the type size stays whatever `scale` asked for.
    const occupancy = knob(options.density, 0.25, 1)
    const rows = Math.floor(height / cell) + 10

    const columns: Column[] = []
    for (let i = 0; i < Math.floor(width / cell); i++) {
      if (Math.random() > occupancy) continue
      columns.push({
        x: i * cell + cell / 2,
        y: Math.random() * height * 2 - height,
        speed: Math.random() * fall * 0.6 + fall * 0.4,
        length: Math.floor(Math.random() * 15) + 8,
        opacity: Math.random() * 0.5 + 0.5,
        // One colour per column: a rain of mixed streams, not mixed glyphs.
        color: pick(colors, columns.length),
        glyphs: Array.from({ length: rows }, glyph),
      })
    }

    return {
      step() {
        // A speed of zero is a frozen frame, not a slow one — the shimmer below
        // would otherwise keep swapping glyphs on a rain that had stopped, and
        // a background that changes at all costs an export every frame in full.
        if (fall <= 0) return

        for (const column of columns) {
          column.y += column.speed

          if (column.y - column.length * cell > height) {
            column.y = -column.length * cell
            column.speed = Math.random() * fall * 0.6 + fall * 0.4
            column.length = Math.floor(Math.random() * 15) + 8
            column.opacity = Math.random() * 0.5 + 0.5
          }

          // Shimmer: swap one glyph at random rather than redrawing the column.
          if (Math.random() < 0.05) {
            column.glyphs[Math.floor(Math.random() * column.glyphs.length)] = glyph()
          }
        }
      },

      paint(ctx) {
        // A solid fill, not a translucent one. The classic trailing effect leaves
        // banding artefacts once the frame is quantised to a GIF palette.
        ctx.fillStyle = backdrop
        ctx.fillRect(0, 0, width, height)

        ctx.font = `bold ${cell}px monospace`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'

        for (const column of columns) {
          for (let i = 0; i < column.length; i++) {
            const y = column.y - i * cell
            if (y < -cell || y > height + cell) continue

            const index = Math.abs(Math.floor((column.y - y) / cell)) % column.glyphs.length

            if (i === 0) {
              ctx.shadowColor = column.color
              ctx.shadowBlur = 8
              ctx.fillStyle = '#ffffff'
            } else if (i === 1) {
              ctx.shadowColor = column.color
              ctx.shadowBlur = 4
              ctx.fillStyle = column.color
            } else {
              ctx.shadowBlur = 0
              ctx.fillStyle = fade(column.color, (1 - i / column.length) * column.opacity)
            }

            ctx.fillText(column.glyphs[index], column.x, y)
          }
        }

        ctx.shadowBlur = 0
      },
    }
  },
}
