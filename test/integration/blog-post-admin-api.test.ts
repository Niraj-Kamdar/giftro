import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { handleListBlogPosts, handleSetBlogPostPublished } from '../../src/lib/api/blogPost'
import { post, expectStatus, type ApiErrorBody } from '../helpers/api'

const db = () => env.DB

type BlogPostView = {
  slug: string
  title: string
  description: string
  published: boolean
  updatedAt: string | null
}

const SEEDED = [
  { slug: '1-gif-intro-generator-architecture', published: 1 },
  { slug: '2-astro-cloudflare-seo-performance', published: 0 },
  { slug: '3-astro-performance-wallet-provider-incident', published: 0 },
  { slug: '4-web3-minting-soulbound-tokens', published: 0 },
]

// `astro:content` only resolves inside a running Astro Worker, not this raw
// D1/workerd test pool — mirrors what the route file would actually fetch.
const ENTRIES = SEEDED.map(({ slug }) => ({
  slug,
  title: slug,
  description: `${slug} description`,
}))

// The shared `truncate()` helper doesn't know about `blog_post` — it's the
// only test file that touches this table — so this file resets it locally to
// exactly what the migration seeds, rather than re-migrating.
const resetBlogPosts = (database: D1Database) =>
  database.batch([
    database.prepare('DELETE FROM blog_post'),
    ...SEEDED.map(({ slug, published }) =>
      database
        .prepare('INSERT INTO blog_post (slug, published, updated_at) VALUES (?, ?, ?)')
        .bind(slug, published, '2026-08-25T00:00:00.000Z'),
    ),
  ])

beforeEach(() => resetBlogPosts(db()))

const list = () => handleListBlogPosts(db(), ENTRIES)
const setPublished = (slug: string, body: unknown, entryExists = true) =>
  handleSetBlogPostPublished(db(), slug, post(body), entryExists)

describe('GET /api/admin/blog-posts', () => {
  it('lists all seeded posts with their published state', async () => {
    const { posts } = await expectStatus<{ posts: BlogPostView[] }>(await list(), 200)

    expect(posts.map((p) => p.slug)).toEqual(SEEDED.map((s) => s.slug))
    expect(posts.find((p) => p.slug === '1-gif-intro-generator-architecture')?.published).toBe(
      true,
    )
    expect(
      posts.filter((p) => p.slug !== '1-gif-intro-generator-architecture').map((p) => p.published),
    ).toEqual([false, false, false])
  })
})

describe('POST /api/admin/blog-post/:slug', () => {
  it('flips a draft to published, reflected in a subsequent GET', async () => {
    const updated = await expectStatus<{ slug: string; published: boolean }>(
      await setPublished('2-astro-cloudflare-seo-performance', { published: true }),
      200,
    )
    expect(updated.published).toBe(true)

    const { posts } = await expectStatus<{ posts: BlogPostView[] }>(await list(), 200)
    expect(posts.find((p) => p.slug === '2-astro-cloudflare-seo-performance')?.published).toBe(
      true,
    )
  })

  it('rejects a non-boolean body', async () => {
    const body = await expectStatus<ApiErrorBody>(
      await setPublished('2-astro-cloudflare-seo-performance', { published: 'yes' }),
      422,
    )
    expect(body.error.code).toBe('VALIDATION_FAILED')
  })

  it('404s for a slug with no matching content entry', async () => {
    const response = await setPublished('does-not-exist', { published: true }, false)
    expect(response.status).toBe(404)
  })

  it('answers a D1 failure with the 500 envelope instead of throwing', async () => {
    // The toggle is the admin's only write on this page; a dead database must
    // come back as something the component can render, not as an uncaught
    // rejection with no body.
    const broken = {
      prepare: () => {
        throw new Error('D1 exploded at SELECT * FROM secret')
      },
    } as unknown as D1Database
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    const response = await handleSetBlogPostPublished(
      broken,
      '2-astro-cloudflare-seo-performance',
      post({ published: true }),
      true,
    )

    const body = await expectStatus<ApiErrorBody>(response, 500)
    expect(body.error.code).toBe('INTERNAL')
    // The driver's message names SQL and stays in the log.
    expect(body.error.message).not.toContain('D1 exploded')
    expect(logged).toHaveBeenCalled()
    logged.mockRestore()
  })
})
