// The SVG half of `lib/sheet/art.ts` (the card draws the same spec on canvas).
//
// It lives apart from `ui.tsx` so that a consumer which only needs the
// portrait does not drag in the QR renderer: `ui.tsx` imports `qrcode` for
// `FancyQR`, and the landing-page search row is a long way from needing a QR
// library to draw an avatar.

import { useMemo } from 'react'
import { ART_GRID, glyphArt } from '../../lib/sheet/art'

export function GlyphArt({
  seed,
  className = '',
  shapes = 7,
}: {
  seed: number
  className?: string
  shapes?: number
}) {
  const art = useMemo(() => glyphArt(seed, shapes), [seed, shapes])

  return (
    <svg viewBox={`0 0 ${ART_GRID} ${ART_GRID}`} className={className} aria-hidden>
      <defs>
        <radialGradient id={`g${seed}`} cx="35%" cy="25%">
          <stop offset="0%" stopColor={art.background} stopOpacity="0.42" />
          <stop offset="100%" stopColor="#07060c" stopOpacity="1" />
        </radialGradient>
      </defs>
      <rect width={ART_GRID} height={ART_GRID} fill={`url(#g${seed})`} />
      <g>
        {Array.from({ length: 10 }, (_, i) => (
          <line
            key={`h${i}`}
            x1="0"
            x2={ART_GRID}
            y1={i * 10}
            y2={i * 10}
            stroke="#ffffff"
            strokeOpacity="0.05"
          />
        ))}
      </g>
      {art.shapes.map((shape, i) => {
        if (shape.kind === 'circle') {
          return (
            <circle
              key={i}
              cx={shape.x}
              cy={shape.y}
              r={shape.size / 2}
              fill={shape.color}
              opacity={shape.opacity}
            />
          )
        }
        if (shape.kind === 'square') {
          return (
            <rect
              key={i}
              x={shape.x - shape.size / 2}
              y={shape.y - shape.size / 2}
              width={shape.size}
              height={shape.size}
              fill="none"
              stroke={shape.color}
              strokeWidth={1.5}
              opacity={shape.opacity}
              transform={`rotate(${shape.rotation} ${shape.x} ${shape.y})`}
            />
          )
        }
        return (
          <path
            key={i}
            d={`M${shape.x} ${shape.y - shape.size / 2}L${shape.x + shape.size / 2} ${
              shape.y + shape.size / 2
            }L${shape.x - shape.size / 2} ${shape.y + shape.size / 2}Z`}
            fill={shape.color}
            opacity={shape.opacity}
          />
        )
      })}
    </svg>
  )
}
