// Brand mark geometry, in one place because it is drawn twice: as SVG in the
// sheet and the forms, and as Path2D on the banner canvas that becomes a GIF.
//
// Keeping the path data here rather than inside the React components is what
// lets the exported GIF show the same GitHub mark the sheet shows. A canvas
// cannot render a React element, and a second hand-drawn copy would drift.
//
// Every mark is a *stroked outline*, not a filled silhouette. The filled
// versions turned Telegram, Facebook and the globe into solid discs, which read
// as blobs next to line-art lucide icons and next to text. These are authored
// the way lucide authors an icon — a 24x24 grid, one uniform stroke width,
// round caps and joins — so a mark sits beside a lucide icon without looking
// like it came from somewhere else.
//
// The consequence for both renderers: paths are `stroke`d, never `fill`ed.

export const MARK_VIEWBOX = 24

/** Stroke width on the 24-unit grid, scaled with the mark like SVG does. */
export const MARK_STROKE = 1.75

export const BRAND_PATHS: Record<string, readonly string[]> = {
  // Three slanted bars. Outlined they need more room between them than the
  // logo gives, or the strokes close up into the solid version at small sizes.
  SolMark: [
    'M7.6 2.5h12.9l-4.1 4.5H3.5z',
    'M16.4 9.75H3.5l4.1 4.5h12.9z',
    'M7.6 17h12.9l-4.1 4.5H3.5z',
  ],

  EthMark: ['M12 2 5 12.4l7 4.1 7-4.1z', 'm5 13.8 7 8.2 7-8.2-7 4.1z'],

  // Two diagonals. The logo's silhouette outlined is a hollow X that fills in
  // at banner size; the crossing strokes are the same shape at line weight.
  XMark: ['M3 2.5 21 21.5', 'M21 2.5 3 21.5'],

  GithubMark: [
    'M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 4 5 4 5 4c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 11c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4',
    'M9 18c-4.51 2-5-2-7-2',
  ],

  TelegramMark: [
    'M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z',
    'm21.854 2.147-10.94 10.939',
  ],

  YoutubeMark: [
    'M2.5 17a24.12 24.12 0 0 1 0-10 2 2 0 0 1 1.4-1.4 49.56 49.56 0 0 1 16.2 0A2 2 0 0 1 21.5 7a24.12 24.12 0 0 1 0 10 2 2 0 0 1-1.4 1.4 49.55 49.55 0 0 1-16.2 0A2 2 0 0 1 2.5 17',
    'm10 15 5-3-5-3z',
  ],

  LinkedinMark: [
    'M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z',
    'M2 9h4v12H2z',
    'M4 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  ],

  InstagramMark: [
    'M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5z',
    'M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z',
    'M17.5 6.5h.01',
  ],

  FacebookMark: ['M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z'],

  TiktokMark: ['M16 3a5 5 0 0 0 5 5', 'M16 3v13a5 5 0 1 1-5-5'],

  /** The globe SITE falls back to. */
  Globe: [
    'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z',
    'M2 12h20',
    'M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z',
  ],

  /** Mail, for the MAIL comm. */
  Mail: [
    'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
    'm22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7',
  ],
}

/** Whether a mark can be drawn at all — the canvas skips the gap when it can't. */
export function hasMark(name: string): boolean {
  return name in BRAND_PATHS
}
