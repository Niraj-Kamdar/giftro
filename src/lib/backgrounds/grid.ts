import { fade, knob, pick, type Options, type Painter, type Style } from './types'

/**
 * A perspective grid receding to a horizon, scrolling toward the viewer.
 *
 * The rows are placed on a reciprocal curve rather than at even spacing, which
 * is what produces the depth — evenly spaced lines read as a flat table.
 */
export const grid: Style = {
  label: 'GRID',

  create(options: Options): Painter {
    const { width, height, colors, backdrop } = options
    const rows = Math.round(knob(options.density, 6, 26))
    const columns = Math.round(knob(options.scale, 6, 30))
    const flow = knob(options.speed, 0, 1.3)
    // The horizon sits above centre so the text, which is vertically centred,
    // lands in the open sky rather than in the busiest part of the floor.
    const horizon = height * 0.42

    let offset = 0

    return {
      step() {
        offset = (offset + flow * 0.02) % 1
      },

      paint(ctx) {
        ctx.fillStyle = backdrop
        ctx.fillRect(0, 0, width, height)

        ctx.lineWidth = 1

        // Floor lines. `t` is the distance into the scene, 0 at the viewer.
        for (let i = 0; i < rows; i++) {
          const t = (i + offset) / rows
          const y = horizon + (height - horizon) * (t * t)
          if (y > height) continue

          ctx.strokeStyle = fade(pick(colors, i), 0.15 + t * 0.5)
          ctx.beginPath()
          ctx.moveTo(0, y)
          ctx.lineTo(width, y)
          ctx.stroke()
        }

        // Rails, all converging on the vanishing point.
        for (let i = 0; i <= columns; i++) {
          const spread = (i / columns - 0.5) * 2

          ctx.strokeStyle = fade(pick(colors, i), 0.1 + (1 - Math.abs(spread)) * 0.25)
          ctx.beginPath()
          ctx.moveTo(width / 2 + spread * width * 2, height)
          ctx.lineTo(width / 2, horizon)
          ctx.stroke()
        }

        // The horizon itself, brightest, with the glow that sells the depth.
        const glow = ctx.createLinearGradient(0, horizon - height * 0.2, 0, horizon)
        glow.addColorStop(0, fade(pick(colors, 0), 0))
        glow.addColorStop(1, fade(pick(colors, 0), 0.28))
        ctx.fillStyle = glow
        ctx.fillRect(0, horizon - height * 0.2, width, height * 0.2)

        ctx.fillStyle = fade(pick(colors, 0), 0.7)
        ctx.fillRect(0, horizon, width, 1)
      },
    }
  },
}
