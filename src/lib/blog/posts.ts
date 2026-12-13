/**
 * Pure blog derivations: publish filtering, ordering, pagination, related
 * posts and reading time.
 *
 * Kept out of the Astro pages so they can be tested in plain node, without a
 * content collection or a Worker. Pages pass in collection entries, which are
 * structurally compatible with `BlogPostLike`.
 */

export type PublishState = { slug: string; published: boolean }

export type BlogPostData = {
  title: string
  description: string
  date: Date
  author: string
  tags: readonly string[]
}

export type BlogPostLike = {
  id: string
  body?: string | null
  data: BlogPostData
}

export const POSTS_PER_PAGE = 6
export const WORDS_PER_MINUTE = 200

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * Keeps only posts D1 says are published. A post with no row is a draft, which
 * matches the admin toggle's default for a new file.
 */
export function filterPublished<T extends { id: string }>(
  entries: readonly T[],
  states: readonly PublishState[],
): T[] {
  const published = new Set(states.filter((state) => state.published).map((state) => state.slug))
  return entries.filter((entry) => published.has(entry.id))
}

/**
 * Newest first. Equal dates fall back to the slug with numeric collation, so
 * `2-...` sorts before `10-...` and the order never depends on input order.
 */
export function sortPostsByDate<T extends { id: string; data: { date: Date } }>(
  posts: readonly T[],
): T[] {
  return [...posts].sort((a, b) => {
    const byDate = b.data.date.getTime() - a.data.date.getTime()
    return byDate !== 0 ? byDate : a.id.localeCompare(b.id, 'en', { numeric: true })
  })
}

export type Page<T> = {
  items: T[]
  page: number
  perPage: number
  totalItems: number
  totalPages: number
  hasPrev: boolean
  hasNext: boolean
}

/**
 * Clamps the requested page into range instead of returning an empty page:
 * `?page=0`, `?page=99` and `?page=banana` all land on a real page. An empty
 * list is one empty page, so the index still renders.
 */
export function paginate<T>(
  items: readonly T[],
  requestedPage: number,
  perPage = POSTS_PER_PAGE,
): Page<T> {
  const size = Math.max(1, Math.floor(perPage))
  const totalItems = items.length
  const totalPages = Math.max(1, Math.ceil(totalItems / size))
  const page = Number.isFinite(requestedPage)
    ? Math.min(Math.max(Math.trunc(requestedPage), 1), totalPages)
    : 1
  const start = (page - 1) * size

  return {
    items: items.slice(start, start + size),
    page,
    perPage: size,
    totalItems,
    totalPages,
    hasPrev: page > 1,
    hasNext: page < totalPages,
  }
}

/**
 * Posts sharing a tag, most shared tags first, then newest. If fewer than
 * `limit` qualify, the rest of the list is filled with recent posts so the
 * section is never half-empty.
 */
export function relatedPosts<
  T extends { id: string; data: { date: Date; tags: readonly string[] } },
>(current: T, posts: readonly T[], limit = 3): T[] {
  const others = posts.filter((post) => post.id !== current.id)
  const currentTags = new Set(current.data.tags)

  const bySharedTags = others
    .map((post) => ({
      post,
      shared: post.data.tags.filter((tag) => currentTags.has(tag)).length,
    }))
    .filter((entry) => entry.shared > 0)
    .sort(
      (a, b) =>
        b.shared - a.shared ||
        b.post.data.date.getTime() - a.post.data.date.getTime() ||
        a.post.id.localeCompare(b.post.id, 'en', { numeric: true }),
    )
    .map((entry) => entry.post)

  if (bySharedTags.length >= limit) return bySharedTags.slice(0, limit)

  const picked = new Set(bySharedTags.map((post) => post.id))
  const recent = sortPostsByDate(others.filter((post) => !picked.has(post.id)))
  return [...bySharedTags, ...recent].slice(0, limit)
}

/** Whole minutes, rounded up, with a floor of one so a short post still reads. */
export function readingTimeMinutes(
  body: string | null | undefined,
  wordsPerMinute = WORDS_PER_MINUTE,
): number {
  const words = body?.trim().match(/\S+/g)?.length ?? 0
  return Math.max(1, Math.ceil(words / wordsPerMinute))
}

/**
 * Formats in UTC on purpose: frontmatter `2026-08-25` is a date, not an
 * instant, and `Date` would otherwise render it as the 24th west of Greenwich.
 */
export function formatPostDate(date: Date): string {
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`
}
