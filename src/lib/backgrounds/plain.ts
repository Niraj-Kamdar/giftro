import { fade, knob, pick, type Options, type Painter, type Style } from './types'

/**
 * The backdrop with one soft glow per palette colour.
 *
 * It is the style for a banner that should not compete with the text, and it is
 * also how you get a gradient: pick two or three colours and the glows blend
 * across the canvas. `speed` drifts them, so plain can be genuinely still —
 * a legitimate thing to want from a banner that will loop forever in a README.
 */
export const plain: Style = {
  label: 'PLAIN',

  create(options: Options): Painter {
    const { width, height, colors, backdrop } = options
    const strength = knob(options.density, 0.08, 0.55)
    const radius = knob(options.scale, 0.3, 1) * Math.max(width, height)
    const drift = knob(options.speed, 0, 0.006)

    // Glows are spread along the canvas rather than stacked, so a two-colour
    // palette reads left-to-right instead of as one muddy centre.
    const glows = colors.map((color, i) => ({
      color,
      x: ((i + 0.5) / colors.length) * width,
      y: i % 2 === 0 ? height * 0.25 : height * 0.75,
      phase: (i / colors.length) * Math.PI * 2,
    }))

    let t = 0

    return {
      step() {
        t += drift
      },

      paint(ctx) {
        ctx.fillStyle = backdrop
        ctx.fillRect(0, 0, width, height)

        for (const glow of glows) {
          const x = glow.x + Math.cos(t + glow.phase) * width * 0.12
          const y = glow.y + Math.sin(t + glow.phase) * height * 0.18

          const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius)
          gradient.addColorStop(0, fade(glow.color, strength))
          gradient.addColorStop(1, fade(glow.color, 0))

          ctx.fillStyle = gradient
          ctx.fillRect(0, 0, width, height)
        }

        // A hairline along the top edge, which is what stops a plain banner from
        // looking like a rendering failure when the glows are turned right down.
        ctx.fillStyle = fade(pick(colors, 0), 0.25)
        ctx.fillRect(0, 0, width, 1)
      },
    }
  },
}
