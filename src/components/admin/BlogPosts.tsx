// Publish/draft toggle for blog posts. A plain list rather than AG Grid — 4
// rows doesn't warrant it. Content (title, description) still comes from
// `blogs/*.md`; this is the one thing here that's actually mutable.

import { useEffect, useState } from 'react'
import { AlertTriangle, BadgeCheck, Loader2, Pause } from '../icons'
import { api } from '../../lib/api/client'

type BlogPost = {
  slug: string
  title: string
  description: string
  published: boolean
  updatedAt: string | null
}

export function BlogPosts() {
  const [posts, setPosts] = useState<BlogPost[] | null>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState<string | null>(null)

  const load = () => {
    api.get<{ posts: BlogPost[] }>('/api/admin/blog-posts').then((result) => {
      if (result.ok) setPosts(result.value.posts)
      else setError(result.error.message)
    })
  }

  useEffect(load, [])

  const toggle = async (post: BlogPost) => {
    setPending(post.slug)
    const result = await api.post<{ published: boolean; updatedAt: string }>(
      `/api/admin/blog-post/${post.slug}`,
      { published: !post.published },
    )
    if (result.ok) {
      setPosts(
        (current) =>
          current?.map((p) => (p.slug === post.slug ? { ...p, ...result.value } : p)) ?? current,
      )
    } else {
      setError(result.error.message)
    }
    setPending(null)
  }

  if (error) {
    return (
      <p className="cut-sm flex items-center gap-2 border border-pink-500/35 bg-pink-500/8 px-4 py-3 font-data text-[11px] text-pink-500">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {error}
      </p>
    )
  }

  if (!posts) {
    return (
      <p className="flex items-center gap-2 font-data text-[11px] text-white/40">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
      </p>
    )
  }

  return (
    <ul className="space-y-3">
      {posts.map((post) => (
        <li key={post.slug} className="cut-sm slab flex items-start justify-between gap-4 p-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="truncate font-display text-sm font-semibold tracking-tight text-white">
                {post.title}
              </h3>
              {post.published ? (
                <span className="inline-flex items-center gap-1 font-display text-[9px] tracking-[0.18em] text-aqua-500">
                  <BadgeCheck className="h-3 w-3" /> PUBLISHED
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 font-display text-[9px] tracking-[0.18em] text-white/35">
                  <Pause className="h-3 w-3" /> DRAFT
                </span>
              )}
            </div>
            <p className="mt-1 truncate text-[12px] text-white/50">{post.description}</p>
          </div>

          <button
            type="button"
            onClick={() => toggle(post)}
            disabled={pending === post.slug}
            className="cut-sm shrink-0 border border-white/10 bg-black/30 px-3 py-1.5 font-display text-[10px] tracking-[0.18em] text-white/60 transition hover:text-white/90 disabled:opacity-40"
          >
            {pending === post.slug ? 'SAVING…' : post.published ? 'UNPUBLISH' : 'PUBLISH'}
          </button>
        </li>
      ))}
    </ul>
  )
}
