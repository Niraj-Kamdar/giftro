// Brand marks as React components.
//
// lucide ships `Github`, `Twitter` and `Instagram` but has deprecated all
// three, and never had YouTube, LinkedIn, Facebook or TikTok — which is why
// those two were falling through the icon registry to a generic globe. A
// company's logo is its own shape; a globe is not a stand-in for it.
//
// The geometry lives in `lib/brand.ts` because the banner canvas draws the
// same marks with Path2D on its way to becoming a GIF. It is stroked, so these
// carry the same stroke attributes lucide sets and inherit `currentColor` the
// same way — a mark and a lucide icon side by side are the same weight.

import { BRAND_PATHS, MARK_STROKE, MARK_VIEWBOX } from '../../lib/brand'

type MarkProps = { className?: string; style?: React.CSSProperties }

function markComponent(name: string, paths: readonly string[]) {
  const Mark = ({ className, style }: MarkProps) => (
    <svg
      viewBox={`0 0 ${MARK_VIEWBOX} ${MARK_VIEWBOX}`}
      className={className}
      style={style}
      fill="none"
      stroke="currentColor"
      strokeWidth={MARK_STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
  Mark.displayName = name
  return Mark
}

/** Every mark in `BRAND_PATHS`, keyed by the same name the icon registry uses. */
export const MARKS: Record<string, (props: MarkProps) => React.ReactElement> =
  Object.fromEntries(
    Object.entries(BRAND_PATHS).map(([name, paths]) => [name, markComponent(name, paths)]),
  )
