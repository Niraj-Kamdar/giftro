// The static half of the command palette, kept out of the component file so
// fast refresh keeps working (a module that exports both a component and
// constants opts out of it).

export type PalettePage = { label: string; href: string; hint: string }

/** Ordered by how often they are the answer. */
export const PALETTE_PAGES: readonly PalettePage[] = [
  { label: 'Search', href: '/app', hint: 'people, orgs, handles' },
  { label: 'Discover', href: '/discover', hint: 'trending, new this week, skills' },
  { label: 'Skills', href: '/skills', hint: 'browse the taxonomy' },
  { label: 'Orgs', href: '/orgs', hint: 'the org directory' },
  { label: 'Events', href: '/events', hint: 'upcoming events' },
  { label: 'Digest', href: '/digest', hint: 'this week on Giftro' },
  { label: 'Blog', href: '/blogs', hint: 'posts and notes' },
  { label: 'Random Giftro', href: '/random', hint: 'discover someone' },
  { label: 'Claim a handle', href: '/new', hint: 'make a Giftro' },
  { label: 'Home', href: '/', hint: 'the landing page' },
]

/** Case-insensitive match on the label or the hint. Pure, and tested. */
export function filterPalettePages(query: string, limit = 5): PalettePage[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return PALETTE_PAGES.slice(0, limit)

  return PALETTE_PAGES.filter(
    (page) =>
      page.label.toLowerCase().includes(needle) || page.hint.toLowerCase().includes(needle),
  ).slice(0, limit)
}
