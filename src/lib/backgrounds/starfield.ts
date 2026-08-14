import { fade, knob, pick, type Options, type Painter, type Style } from './types'

interface Star {
  /** Position in a space centred on the vanishing point, before projection. */
  x: number
  y: number
  /** Depth. Small is close, and close is big and bright. */
  z: number
  color: string
}

/**
 * Stars flying past the viewer, projected from a point at the centre.
 *
 * Each star keeps its previous depth so it can be drawn as a streak rather than
 * a dot — at the frame rates a banner GIF runs at, dots strobe and streaks read
 * as motion.
 */
export const starfield: Style = {
  label: 'STARS',

  create(options: Options): Painter {
    const { width, height, colors, backdrop } = options
    const count = Math.round(knob(options.density, 30, 400))
    const warp = knob(options.speed, 0, 0.03)
    const size = knob(options.scale, 0.6, 3)
    const cx = width / 2
    const cy = height / 2

    const spawn = (i: number): Star => ({
      x: (Math.random() - 0.5) * 2,
      y: (Math.random() - 0.5) * 2,
      z: Math.random() * 0.9 + 0.1,
      color: pick(colors, i),
    })

    const stars: Star[] = Array.from({ length: count }, (_, i) => spawn(i))
    let previous = stars.map((star) => star.z)

    return {
      step() {
        previous = stars.map((star) => star.z)

        for (let i = 0; i < stars.length; i++) {
          stars[i].z -= warp
          // Past the viewer: recycle it to the back rather than allocating, and
          // reset its trail so it does not streak across the whole canvas.
          if (stars[i].z <= 0.05) {
            stars[i] = { ...spawn(i), z: 1 }
            previous[i] = 1
          }
        }
      },

      paint(ctx) {
        ctx.fillStyle = backdrop
        ctx.fillRect(0, 0, width, height)

        ctx.lineCap = 'round'

        for (let i = 0; i < stars.length; i++) {
          const star = stars[i]
          const near = 1 - star.z

          const x = cx + (star.x / star.z) * width * 0.5
          const y = cy + (star.y / star.z) * height * 0.5
          const px = cx + (star.x / previous[i]) * width * 0.5
          const py = cy + (star.y / previous[i]) * height * 0.5

          if (x < -width || x > width * 2 || y < -height || y > height * 2) continue

          ctx.strokeStyle = fade(star.color, 0.15 + near * 0.75)
          ctx.lineWidth = Math.max(0.4, near * size)
          ctx.beginPath()
          ctx.moveTo(px, py)
          ctx.lineTo(x, y)
          ctx.stroke()
        }
      },
    }
  },
}
