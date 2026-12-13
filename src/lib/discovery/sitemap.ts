/**
 * Sitemap entries for the discovery surfaces (F-050). Pure, so the escaping and
 * the dedupe are testable without a Worker; the route supplies the skills and
 * orgs from D1.
 */

export type DiscoverySitemapInput = {
  /** Skill slugs, already URL-safe. */
  skills: readonly string[]
  /** Org handles. */
  orgs: readonly string[]
}

const escape = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const entry = (base: string, path: string) => `  <url><loc>${base}${escape(path)}</loc></url>`

export function buildDiscoverySitemapUrls(
  { skills, orgs }: DiscoverySitemapInput,
  origin = 'https://giftro.fun',
): string[] {
  const base = origin.replace(/\/+$/, '')

  // Slugs are the identity of a landing page, so two spellings that slug the
  // same (`Node.js`, `Nodejs`) are one URL, listed once.
  const uniqueSkills = [...new Set(skills.map((skill) => skill.toLowerCase()))]
  const uniqueOrgs = [...new Set(orgs.map((handle) => handle.toLowerCase()))]

  return [
    entry(base, '/discover'),
    entry(base, '/digest'),
    entry(base, '/skills'),
    entry(base, '/badges'),
    entry(base, '/places'),
    ...uniqueSkills.map((skill) => entry(base, `/skills/${skill}`)),
    ...uniqueOrgs.map((handle) => entry(base, `/orgs/${handle}`)),
  ]
}
