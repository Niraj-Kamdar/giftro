import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { getEntry } from 'astro:content'
import { handleSetBlogPostPublished } from '../../../../lib/api/blogPost'

export const prerender = false

export const POST: APIRoute = async ({ params, request }) => {
  const slug = params.slug!
  const entry = await getEntry('blog', slug)
  return handleSetBlogPostPublished(env.DB, slug, request, entry !== undefined)
}
