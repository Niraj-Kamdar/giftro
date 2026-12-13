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
