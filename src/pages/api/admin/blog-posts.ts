import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { getCollection, type CollectionEntry } from 'astro:content'
import { handleListBlogPosts } from '../../../lib/api/blogPost'

export const prerender = false

export const GET: APIRoute = async () => {
  const entries: CollectionEntry<'blog'>[] = await getCollection('blog')
  return handleListBlogPosts(
    env.DB,
    entries.map((entry) => ({ slug: entry.id, title: entry.data.title, description: entry.data.description })),
  )
}
