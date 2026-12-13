// F-084: the Aura history chart.
//
// One bar per `aura_ledger` movement (a vouch cycle's target/voter movement, a
// contest reversal, a vesting release), drawn as plain SVG. No chart library:
// the whole chart is a dozen rects on a fixed viewBox, and a dependency for
// that would be more code to keep than the code it replaces.
//
// Accessible by construction rather than by adding a caption afterwards: the
// svg is `role="img"` with a spoken summary, every bar carries its own tooltip,
// and the same series is repeated as a visually hidden list for a screen
// reader that cannot see the shape at all.
//
// An empty series renders nothing. The sheet's Aura panel already shows the
// live breakdown in that case, and an empty frame would be worse than no chart.

import type { AuraHistoryPoint } from '../../lib/sheet/view'

/** Colours come from the sheet's accents, so the chart follows a theme. */
const KIND_COLOUR: Record<string, string> = {
  VOUCH_TARGET: 'var(--color-aqua-500, #00f5d4)',
  VOUCH_VOTER: 'var(--color-lavender-500, #9b5de5)',
  CONTEST: 'var(--color-pink-500, #f15bb5)',
  VESTING: 'var(--color-banana-500, #fee440)',
}

const FALLBACK_COLOUR = 'rgba(255,255,255,0.55)'

const sortLabel = (value: number): string => `${value >= 0 ? '+' : ''}${value.toLocaleString()}`

/** `2026-12-13T…` → `2026-12-13`. A date, never a localised instant. */
const day = (iso: string): string => iso.slice(0, 10)

export function AuraHistoryChart({
  points,
  total,
}: {
  points: readonly AuraHistoryPoint[]
  /** The sheet's whole Aura now, not the ledger's running balance. */
  total: number
}) {
  if (points.length === 0) return null

  const net = points.reduce((sum, point) => sum + point.delta, 0)
  const maxAbs = Math.max(1, ...points.map((point) => Math.abs(point.delta)))

  // Geometry: 100 wide, 36 tall, zero on the middle line. A positive movement
  // grows up, a negative one down, so a downvote reads as a loss at a glance.
  const WIDTH = 100
  const HEIGHT = 36
  const MID = HEIGHT / 2
  const HALF = MID - 3
  const slot = WIDTH / points.length
  const gap = Math.min(1, slot * 0.2)

  const summary =
    `Aura history: ${points.length} movement${points.length === 1 ? '' : 's'}, ` +
    `net ${sortLabel(net)}, current total ${total.toLocaleString()}.`

  return (
    <figure className="border-b border-white/8 pb-3">
      <figcaption className="mb-1.5 flex items-baseline justify-between gap-3">
        <span className="font-display text-[10px] tracking-[0.2em] text-white/80">
          AURA HISTORY
        </span>
        <span className="font-data text-[10px] text-white/55">
          {sortLabel(net)} NET · {total.toLocaleString()} NOW
        </span>
      </figcaption>

      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={summary}
        className="h-10 w-full"
      >
        <line
          x1="0"
          x2={WIDTH}
          y1={MID}
          y2={MID}
          stroke="rgba(255,255,255,0.14)"
          strokeWidth="0.5"
        />
        {points.map((point, index) => {
          const height = Math.max(1, (Math.abs(point.delta) / maxAbs) * HALF)
          const x = index * slot + gap / 2
          const width = Math.max(0.4, slot - gap)

          return (
            <rect
              key={point.id}
              x={x}
              y={point.delta >= 0 ? MID - height : MID}
              width={width}
              height={height}
              fill={KIND_COLOUR[point.kind] ?? FALLBACK_COLOUR}
              opacity="0.85"
            >
              <title>{`${point.label} ${sortLabel(point.delta)} · ${day(point.createdAt)}`}</title>
            </rect>
          )
        })}
      </svg>

      {/* The same numbers, in text. `sr-only` keeps the chart compact while
          leaving nothing dependent on being able to see colour or height. */}
      <ul className="sr-only">
        {points.map((point) => (
          <li key={point.id}>
            {point.label}: {sortLabel(point.delta)} Aura on {day(point.createdAt)}, running
            balance {point.aura.toLocaleString()}.
          </li>
        ))}
      </ul>
    </figure>
  )
}
