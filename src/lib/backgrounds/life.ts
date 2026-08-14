import { fade, knob, pick, type Options, type Painter, type Style } from './types'

/**
 * Conway's Life, with the grid holding each cell's *age* in generations rather
 * than a boolean.
 *
 * That is the whole reason the palette means anything here: a cell born this
 * generation takes the first colour and every generation it survives moves it
 * along the list, so the churn at the edge of a colony reads as one colour and
 * the still lifes it settles into read as another. With a single colour picked
 * it looks exactly like the version that stored booleans.
 */
/** How strongly a live cell is painted. See the draw call for why it is low. */
const CELL_OPACITY = 0.3

/**
 * Generations run before the first frame is shown.
 *
 * A random soup is at its densest at generation zero and thins out fast as the
 * cells with too many neighbours die — so the one board nobody should ever see
 * is the one Life starts from. Settling first means the banner opens on a board
 * that is already mostly gliders and still lifes.
 */
const SETTLE = 12

export const life: Style = {
  label: 'LIFE',

  create(options: Options): Painter {
    const { width, height, colors, backdrop } = options
    const cell = Math.round(knob(options.scale, 3, 16))
    // Kept well under the ~0.3 that reads as a solid sheet at a glance. Life
    // thins itself out anyway; starting lower is what stops the opening frames
    // from being a wall.
    const seed = knob(options.density, 0.03, 0.22)
    // Generations per frame is inverted: a higher speed waits fewer frames.
    // Zero means zero, as it does in every other style — a still background is
    // what makes an export small (see `gifEncoder`), so it has to actually hold
    // rather than merely crawl.
    const every =
      options.speed <= 0 ? 0 : Math.max(1, Math.round(knob(100 - options.speed, 1, 14)))

    const cols = Math.ceil(width / cell)
    const rows = Math.ceil(height / cell)

    let grid: number[][] = Array.from({ length: rows }, () =>
      Array.from({ length: cols }, () => (Math.random() < seed ? 1 : 0)),
    )
    let frame = 0

    const neighbours = (x: number, y: number) => {
      let count = 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue
          // The board wraps, so a glider crossing the edge comes back rather
          // than being eaten by it.
          if (grid[(y + dy + rows) % rows][(x + dx + cols) % cols] > 0) count++
        }
      }
      return count
    }

    const generation = () => {
      const next: number[][] = Array.from({ length: rows }, () =>
        Array.from({ length: cols }, () => 0),
      )

      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const age = grid[y][x]
          const live = neighbours(x, y)

          if (age > 0 && (live === 2 || live === 3)) next[y][x] = age + 1
          else if (age === 0 && live === 3) next[y][x] = 1
        }
      }

      // Life on a small board reaches a still pattern and stops being an
      // animation, so drop the occasional glider in to keep it moving.
      if (Math.random() < 0.05) {
        const x = 2 + Math.floor(Math.random() * Math.max(1, cols - 4))
        const y = 2 + Math.floor(Math.random() * Math.max(1, rows - 4))
        for (const [dx, dy] of [
          [0, 0],
          [1, 1],
          [-1, 2],
          [0, 2],
          [1, 2],
        ]) {
          next[(y + dy) % rows][(x + dx + cols) % cols] = 1
        }
      }

      grid = next
    }

    for (let i = 0; i < SETTLE; i++) generation()

    return {
      step() {
        if (every === 0) return
        frame++
        if (frame % every !== 0) return
        generation()
      },

      paint(ctx) {
        ctx.fillStyle = backdrop
        ctx.fillRect(0, 0, width, height)

        for (let y = 0; y < rows; y++) {
          for (let x = 0; x < cols; x++) {
            const age = grid[y][x]
            if (age === 0) continue

            // Age saturates at the end of the palette: a cell that has survived
            // twenty generations should look the same as one that survived ten.
            const color = pick(colors, Math.min(age - 1, colors.length - 1))

            // Held well back. A dense board is a lot of solid colour, and at
            // full strength it competes with the text it sits behind — this is
            // a background, and the line typing over it is the subject.
            ctx.shadowColor = color
            ctx.shadowBlur = 2
            ctx.fillStyle = fade(color, CELL_OPACITY)
            ctx.fillRect(x * cell + 1, y * cell + 1, cell - 2, cell - 2)
          }
        }

        ctx.shadowBlur = 0

        // The lattice is what makes it read as a board rather than as noise.
        ctx.strokeStyle = fade(pick(colors, 0), 0.05)
        ctx.lineWidth = 0.5

        for (let x = 0; x <= width; x += cell) {
          ctx.beginPath()
          ctx.moveTo(x, 0)
          ctx.lineTo(x, height)
          ctx.stroke()
        }

        for (let y = 0; y <= height; y += cell) {
          ctx.beginPath()
          ctx.moveTo(0, y)
          ctx.lineTo(width, y)
          ctx.stroke()
        }
      },
    }
  },
}
