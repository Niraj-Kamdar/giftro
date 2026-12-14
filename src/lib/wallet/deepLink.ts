/**
 * Getting a phone into the wallet flow.
 *
 * A browser extension cannot be installed on a phone, so "connect your wallet"
 * on mobile has to mean "open this page inside your wallet's browser" -- the
 * wallet is the browser there. Every wallet spells that universal link
 * differently, so this is a small closed table of the ones we know, plus a
 * plain install URL for the rest (the adapter already publishes one).
 *
 * Pure, so the encoding -- which is the part that breaks -- is tested without
 * a browser. Nothing here decides *when* to offer a link; the modal does.
 */

/** One wallet the modal can offer. `url` is the adapter's install page. */
export type WalletHandoff = { name: string; url: string }

/** A universal link into a wallet's in-app browser, or `null` if unknown. */
type BrowseLink = (page: string, referrer: string) => string

const encode = encodeURIComponent

/**
 * Only wallets with a documented browse endpoint. `page` is the URL to open,
 * `referrer` the origin that sent it -- both are encoded as path/query
 * components, so a page URL containing `?` or `#` cannot break the outer link.
 */
const BROWSE_LINKS: Record<string, BrowseLink> = {
  Phantom: (page, referrer) =>
    `https://phantom.app/ul/browse/${encode(page)}?ref=${encode(referrer)}`,
  Solflare: (page, referrer) =>
    `https://solflare.com/ul/v1/browse/${encode(page)}?ref=${encode(referrer)}`,
  Backpack: (page, referrer) =>
    `https://backpack.app/ul/browse/${encode(page)}?ref=${encode(referrer)}`,
}

export function walletBrowseLink(
  walletName: string,
  page: string,
  referrer: string,
): string | null {
  const build = BROWSE_LINKS[walletName]
  return build ? build(page, referrer) : null
}

/**
 * What one wallet row should be: a deep link into its browser when we know
 * one, otherwise its install page. `browse` lets the label say which it is
 * instead of pretending both do the same thing.
 */
export function walletHandoff(
  wallet: WalletHandoff,
  page: string,
  referrer: string,
): { name: string; href: string; browse: boolean } {
  const deep = walletBrowseLink(wallet.name, page, referrer)
  return deep
    ? { name: wallet.name, href: deep, browse: true }
    : { name: wallet.name, href: wallet.url, browse: false }
}

/** Coarse and honest: enough to offer the phone path, never used for content. */
export function isMobileUserAgent(userAgent: string): boolean {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent)
}
