/**
 * The one place a discovery landing page's URL is spelled. A canonical tag
 * that disagrees with the link that points at it is worse than no canonical at
 * all, so both sides call these.
 */

export function skillLandingPath(slug: string): string {
  return `/skills/${slug}`
}

export function orgLandingPath(handle: string): string {
  return `/orgs/${handle}`
}
