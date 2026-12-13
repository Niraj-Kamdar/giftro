// Small, pure pieces of the share menu. Kept out of the component so the
// encoding is testable without a DOM, and so the menu itself stays a thin
// render of plain strings.

/** A stored/display URL (`giftro.fun/niraj`) as something a browser can open. */
export function absoluteUrl(url: string): string {
  return /^https?:\/\//i.test(url) ? url : `https://${url}`
}

/**
 * X's web intent. `text` becomes the line above the link; leaving it out makes
 * X unfurl the URL on its own, which is what the sheet's OG card is for.
 */
export function xIntentUrl(url: string, text?: string): string {
  const params = new URLSearchParams({ url: absoluteUrl(url) })
  if (text?.trim()) params.set('text', text.trim())
  return `https://x.com/intent/post?${params.toString()}`
}

/**
 * The Discord-friendly form. Discord renders markdown in a message, so the
 * title is bolded and the link sits on its own line where its unfurl can
 * attach; pasting a bare URL loses the name of the thing being shared.
 */
export function discordSnippet(title: string, url: string): string {
  const link = absoluteUrl(url)
  const name = title.trim()
  return name ? `**${name}**\n${link}` : link
}

/**
 * The widget URL for a sheet: `giftro.fun/niraj` → `giftro.fun/embed/niraj`.
 * Already-embed URLs are left alone rather than nested.
 */
export function embedUrl(url: string): string {
  const parsed = new URL(absoluteUrl(url))
  const segments = parsed.pathname.split('/').filter(Boolean)
  const handle = segments[0] === 'embed' ? segments[1] : segments[0]
  return `${parsed.origin}/embed/${handle ?? ''}`
}

/** HTML attribute context: quotes and angle brackets must not escape. */
function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/**
 * The iframe a person pastes into their own site. No `allow` permissions:
 * the embed has nothing that could ask for a camera or a wallet, and an
 * over-permissive snippet would be copied around with the widget.
 */
export function embedSnippet(
  url: string,
  title = 'Giftro',
  width = 480,
  height = 640,
): string {
  return (
    `<iframe src="${escapeAttribute(embedUrl(url))}" width="${width}" height="${height}" ` +
    `title="${escapeAttribute(title)}" loading="lazy" ` +
    `style="border:0;max-width:100%"></iframe>`
  )
}
