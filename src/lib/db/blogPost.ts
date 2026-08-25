/**
 * Publish state for blog posts. Post content lives in `blogs/*.md` and is
 * baked in at build time; this table is the one piece of that state that
 * needs to flip without a rebuild.
 */

export type BlogPostState = { slug: string; published: boolean; updatedAt: string }

type BlogPostRow = { slug: string; published: number; updated_at: string }

const toState = (row: BlogPostRow): BlogPostState => ({
  slug: row.slug,
  published: row.published === 1,
  updatedAt: row.updated_at,
})

export async function listBlogPostStates(db: D1Database): Promise<BlogPostState[]> {
  const { results } = await db
    .prepare('SELECT slug, published, updated_at FROM blog_post')
    .all<BlogPostRow>()
  return results.map(toState)
}

export async function findBlogPostState(db: D1Database, slug: string): Promise<BlogPostState | null> {
  const row = await db
    .prepare('SELECT slug, published, updated_at FROM blog_post WHERE slug = ?')
    .bind(slug)
    .first<BlogPostRow>()
  return row ? toState(row) : null
}

export async function setBlogPostPublished(
  db: D1Database,
  slug: string,
  published: boolean,
  now = new Date().toISOString(),
): Promise<BlogPostState> {
  const row = await db
    .prepare(
      `INSERT INTO blog_post (slug, published, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(slug) DO UPDATE SET published = excluded.published, updated_at = excluded.updated_at
       RETURNING slug, published, updated_at`,
    )
    .bind(slug, published ? 1 : 0, now)
    .first<BlogPostRow>()

  return toState(row!)
}
