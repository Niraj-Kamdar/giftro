import { fade, knob, pick, type Options, type Painter, type Style } from './types'

/**
 * Stacked sine bands, one per palette colour.
 *
 * Each band is filled to the bottom rather than stroked, so the colours layer
 * into a horizon instead of crossing each other — which is what keeps it
 * readable behind text at 200px tall.
 */
export const waves: Style = {
  label: 'WAVES',

  create(options: Options): Painter {
    const { width, height, colors, backdrop } = options
    // More bands than colours, so density is a real knob even on one colour.
    const bands = Math.round(knob(options.density, 2, 9))
    const amplitude = knob(options.scale, 0.04, 0.3) * height
    const flow = knob(options.speed, 0, 0.05)
    // Coarse enough to draw quickly, fine enough that the curve has no corners.
    const stride = 6

    let t = 0

    return {
      step() {
        t += flow
      },

      paint(ctx) {
        ctx.fillStyle = backdrop
        ctx.fillRect(0, 0, width, height)

        for (let band = 0; band < bands; band++) {
          // Back bands sit higher and move slower, which reads as distance.
          const depth = band / bands
          const base = height * (0.35 + depth * 0.55)
          const color = pick(colors, band)

          ctx.beginPath()
          ctx.moveTo(0, height)

          for (let x = 0; x <= width; x += stride) {
            const phase = t * (1 + depth) + band * 1.7
            const y =
              base +
              Math.sin(x * 0.012 + phase) * amplitude * (1 - depth * 0.5) +
              Math.sin(x * 0.031 - phase * 1.4) * amplitude * 0.35
            ctx.lineTo(x, y)
          }

          ctx.lineTo(width, height)
          ctx.closePath()

          ctx.fillStyle = fade(color, 0.1 + depth * 0.16)
          ctx.fill()

          ctx.strokeStyle = fade(color, 0.4 + depth * 0.3)
          ctx.lineWidth = 1
          ctx.stroke()
        }
      },
    }
  },
}
