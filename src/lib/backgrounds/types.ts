// What every background style is handed, and what it hands back.
//
// The v1 shape gave a style one hex colour and nothing else; everything that
// made it look the way it looked — how many particles, how fast they moved, how
// big a Life cell was, what the base fill was — was a constant buried in the
// file. That is what made the backgrounds impossible to tune.
//
// The replacement is deliberately *not* a per-style union. Every style wants
// the same four things — a palette, a base fill, how much there is, how fast it
// moves, how big it is — and each reads them in its own units. One uniform set
// means the editor is one set of controls rather than four, and switching style
// keeps everything you had already dialled in.

/**
 * How many times a second a painter is stepped — everywhere, preview and
 * export alike.
 *
 * A style's SPEED knob is calibrated in steps, not seconds, so whatever drives
 * `step()` decides how fast the background actually looks. Driving it from the
 * frame rate is what made a 5fps export run every background at a third of the
 * speed it was tuned at, while the preview beside it ran correctly. Motion is
 * a property of the banner; the frame rate is a property of the file.
 */
export const BACKGROUND_HZ = 15

/**
 * How many times a painter should have been stepped by a given moment.
 *
 * Callers step up to this count rather than once per frame they draw, which is
 * what keeps the preview and an export of any frame rate showing the same
 * motion at the same speed.
 */
export function stepsBy(timeMs: number): number {
  return Math.round((timeMs / 1000) * BACKGROUND_HZ)
}

/** A style's whole input. The three knobs are 0–100; a style maps its own range. */
export interface Options {
  /**
   * The palette, one colour minimum. Styles that used to take a single colour
   * now spread the list across whatever they draw many of — particles, Life
   * generations, matrix columns — so a second colour is never wasted.
   */
  colors: string[]
  /** The fill behind the animation. Every style used to hardcode `#0a0a0a`. */
  backdrop: string
  /** How much there is: particle count, seed density, how many lines. */
  density: number
  /** How fast it moves. 0 is a still image, which is a legitimate banner. */
  speed: number
  /** How big the elements are: cell size, glyph size, dot radius. */
  scale: number
  width: number
  height: number
}

/**
 * A style instance with its state closed over.
 *
 * State lives in the closure rather than in a union of optional fields on a
 * shared `BackgroundState`, which is what let the old dispatcher hold a
 * `particles?` and a `gameOfLifeGrid?` at once and check both at every call.
 */
export interface Painter {
  /** Advance one frame. Mutates; a frame is drawn immediately after. */
  step(): void
  paint(ctx: CanvasRenderingContext2D): void
}

export interface Style {
  readonly label: string
  create(options: Options): Painter
}

/** Maps a 0–100 knob onto the range a style actually wants. */
export function knob(value: number, min: number, max: number): number {
  return min + (Math.min(100, Math.max(0, value)) / 100) * (max - min)
}

/** A palette colour by index, cycling — a style may want more than were picked. */
export function pick(colors: string[], index: number): string {
  return colors[((index % colors.length) + colors.length) % colors.length]
}

/**
 * `#rrggbb` with an alpha channel.
 *
 * Written as an 8-digit hex rather than `rgba()` because it is built inside
 * per-particle draw loops, and the string concatenation is measurably cheaper
 * than formatting three parsed integers on every frame.
 */
export function fade(hex: string, opacity: number): string {
  const a = Math.round(Math.min(1, Math.max(0, opacity)) * 255)
  return `${hex}${a.toString(16).padStart(2, '0')}`
}
