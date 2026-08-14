import { fade, knob, pick, type Options, type Painter, type Style } from './types'

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  radius: number
  opacity: number
  color: string
}

export const particles: Style = {
  label: 'PARTICLES',

  create(options: Options): Painter {
    const { width, height, colors, backdrop } = options
    const count = Math.round(knob(options.density, 12, 180))
    const drift = knob(options.speed, 0, 1.4)
    const size = knob(options.scale, 0.6, 3.6)
    // Links thin out as the field gets denser, or a busy banner turns into a
    // solid web. The reach is in the same units as the canvas, not the knob.
    const reach = knob(options.scale, 50, 120) * (60 / Math.max(count, 1) + 0.6)

    const field: Particle[] = Array.from({ length: count }, (_, i) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * drift,
      vy: (Math.random() - 0.5) * drift,
      radius: Math.random() * size + size * 0.4,
      opacity: Math.random() * 0.5 + 0.2,
      // Each particle keeps one palette colour for life, so the field reads as
      // a mix rather than flickering between colours as it moves.
      color: pick(colors, i),
    }))

    return {
      step() {
        for (const p of field) {
          p.x += p.vx
          p.y += p.vy

          if (p.x < 0) p.x = width
          if (p.x > width) p.x = 0
          if (p.y < 0) p.y = height
          if (p.y > height) p.y = 0
        }
      },

      paint(ctx) {
        ctx.fillStyle = backdrop
        ctx.fillRect(0, 0, width, height)

        for (const p of field) {
          ctx.beginPath()
          ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2)
          ctx.fillStyle = fade(p.color, p.opacity)
          ctx.fill()

          ctx.beginPath()
          ctx.arc(p.x, p.y, p.radius * 2, 0, Math.PI * 2)
          ctx.fillStyle = fade(p.color, p.opacity * 0.2)
          ctx.fill()
        }

        ctx.lineWidth = 0.5

        for (let i = 0; i < field.length; i++) {
          for (let j = i + 1; j < field.length; j++) {
            const dx = field[i].x - field[j].x
            const dy = field[i].y - field[j].y
            const distance = Math.sqrt(dx * dx + dy * dy)
            if (distance >= reach) continue

            // The link fades with distance and takes the colour of the particle
            // it starts from, so a two-colour field gets two-colour webbing.
            ctx.strokeStyle = fade(field[i].color, 0.16 * (1 - distance / reach))
            ctx.beginPath()
            ctx.moveTo(field[i].x, field[i].y)
            ctx.lineTo(field[j].x, field[j].y)
            ctx.stroke()
          }
        }
      },
    }
  },
}
