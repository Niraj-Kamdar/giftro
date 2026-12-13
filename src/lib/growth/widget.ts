/**
 * F-111: the embeddable badge widget.
 *
 * A single self-contained SVG with no script, no font fetch and no external
 * image: it can sit in a README, a personal site or an email-safe HTML block,
 * and it renders identically offline. The whole thing is a pure string
 * builder so escaping is testable without a Worker.
 *
 * Every interpolated value goes through `escapeXml`, including the handle and
 * the numbers. The handle is charset-validated upstream, but a widget is
 * copied into somebody else's page -- the place to trust the input least is
 * exactly here.
 */

export type WidgetInput = {
  handle: string
  displayName: string
  /** Sheet level (1-based). Clamped, because it comes from a derivation. */
  level: number
  /** Claimed badges. */
  badges: number
  /** Request origin, so the link works in dev and production alike. */
  origin: string
}

const WIDTH = 340
const HEIGHT = 96

/** XML text and attribute escaping: the five characters that can change meaning. */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function clampCount(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.trunc(value))
}

/** `origin` is only ever a URL's origin; escaping still applies. */
function profileUrl(origin: string, handle: string): string {
  const base = origin.replace(/\/+$/, '')
  return `${base}/${encodeURIComponent(handle)}`
}

/**
 * The SVG. Layout is a labelled plate: handle on the first line, level and
 * badge count on the second, and the whole plate is one link back to the
 * sheet. Text is deliberately short so a long handle truncates in the caller
 * (the handle validator already caps it) rather than overflowing the box.
 */
export function renderBadgeWidget(input: WidgetInput): string {
  const handle = escapeXml(input.handle)
  const displayName = escapeXml(input.displayName)
  const href = escapeXml(profileUrl(input.origin, input.handle))
  const level = clampCount(input.level)
  const badges = clampCount(input.badges)
  const stats = `LVL ${level} · ${badges} BADGE${badges === 1 ? '' : 'S'}`
  const label = `${input.handle}: level ${level}, ${badges} badge${badges === 1 ? '' : 's'}`

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(label)}">
  <title>${escapeXml(label)}</title>
  <a href="${href}" target="_blank" rel="noopener noreferrer">
    <rect x="0.5" y="0.5" width="${WIDTH - 1}" height="${HEIGHT - 1}" rx="10" fill="#04040a" stroke="#1c1c2a"/>
    <rect x="0.5" y="0.5" width="4" height="${HEIGHT - 1}" rx="2" fill="#00f5d4"/>
    <text x="20" y="26" fill="#8a8fa3" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="9" letter-spacing="2.2">GIFTRO</text>
    <text x="20" y="51" fill="#ffffff" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="18" font-weight="700">@${handle}</text>
    <text x="20" y="71" fill="#00f5d4" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" letter-spacing="1.4">${escapeXml(stats)}</text>
    <text x="20" y="85" fill="#8a8fa3" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="8" letter-spacing="0.8">${displayName}</text>
    <text x="${WIDTH - 20}" y="85" text-anchor="end" fill="#8a8fa3" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="8">giftro</text>
  </a>
</svg>
`
}

/** The HTML a person pastes into their own page. Also JS-free. */
export function widgetSnippet(origin: string, handle: string): string {
  const src = escapeXml(`${origin.replace(/\/+$/, '')}/api/widget/${encodeURIComponent(handle)}.svg`)
  const href = escapeXml(profileUrl(origin, handle))
  return `<a href="${href}" rel="noopener"><img src="${src}" alt="Giftro badge for ${escapeXml(handle)}" width="340" height="96" loading="lazy" /></a>`
}
