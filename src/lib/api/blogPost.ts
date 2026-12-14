/**
 * Admin surface over blog publish state. Content (title, description, id)
 * comes from the `blog` content collection; `published` comes from D1 — a
 * post with no `blog_post` row is treated as draft, matching the site's
 * default-unpublished behaviour for new files nobody has toggled yet.
 *
 * Collection reads (`astro:content`) happen in the route files, not here —
 * that virtual module only resolves inside a running Astro Worker, and this
 * layer is meant to be testable without one. Route files pass in what they
 * already fetched.
 */

import { FieldReader } from '../validation/field'
import { listBlogPostStates, setBlogPostPublished } from '../db/blogPost'
import { invalidBody, json, notFound, readJsonBody, runWrite } from './http'

export type BlogEntry = { slug: string; title: string; description: string }

export async function handleListBlogPosts(db: D1Database, entries: BlogEntry[]): Promise<Response> {
  const states = await listBlogPostStates(db)
  const stateBySlug = new Map(states.map((state) => [state.slug, state]))

  const posts = entries
    .map((entry) => {
      const state = stateBySlug.get(entry.slug)
      return {
        slug: entry.slug,
        title: entry.title,
        description: entry.description,
        published: state?.published ?? false,
        updatedAt: state?.updatedAt ?? null,
      }
    })
    .sort((a, b) => a.slug.localeCompare(b.slug))

  return json({ posts })
}

export async function handleSetBlogPostPublished(
  db: D1Database,
  slug: string,
  request: Request,
  entryExists: boolean,
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const reader = new FieldReader(body.body)
  if (!reader.has('published')) return invalidBody([{ field: 'published', reason: 'REQUIRED' }])
  const published = reader.bool('published')
  if (!reader.ok) return invalidBody(reader.errors)

  if (!entryExists) return notFound('blog post')

  // A failed D1 write is the ordinary 500 envelope, not an uncaught rejection:
  // the admin toggle has to be able to show the failure and stay on the page.
  const written = await runWrite(() => setBlogPostPublished(db, slug, published!))
  if (!written.ok) return written.response
  return json(written.value)
}
