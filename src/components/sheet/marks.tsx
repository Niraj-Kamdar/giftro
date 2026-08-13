// Brand marks as React components.
//
// lucide ships `Github`, `Twitter` and `Instagram` but has deprecated all
// three, and never had YouTube, LinkedIn, Facebook or TikTok — which is why
// those two were falling through the icon registry to a generic globe. A
// company's logo is its own shape; a globe is not a stand-in for it.
//
// The geometry lives in `lib/brand.ts` because the banner canvas draws the
// same marks with Path2D on its way to becoming a GIF.

import { BRAND_PATHS, MARK_VIEWBOX, type MarkPath } from '../../lib/brand'

type MarkProps = { className?: string; style?: React.CSSProperties }

function markComponent(name: string, paths: readonly MarkPath[]) {
  const Mark = ({ className, style }: MarkProps) => (
    <svg
      viewBox={`0 0 ${MARK_VIEWBOX} ${MARK_VIEWBOX}`}
      className={className}
      style={style}
      fill="currentColor"
      aria-hidden
    >
      {paths.map((path) => (
        <path key={path.d} d={path.d} opacity={path.opacity} />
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
