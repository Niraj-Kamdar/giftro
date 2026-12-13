/**
 * RSS 2.0 and JSON Feed builders for the blog.
 *
 * Pure string/object builders so the feed can be tested without a Worker or a
 * content collection. The routes do the D1 publish filtering and hand in the
 * final list; nothing here reads a database.
 */

import type { BlogPostLike } from './posts'

export type FeedOptions = {
  /** Origin only, e.g. `https://giftro.fun`. */
  site: string
  /** Path of the feed itself, used for the self link. */
  feedPath: string
  title?: string
  description?: string
  language?: string
}

export const FEED_TITLE = 'Giftro Blog'
export const FEED_DESCRIPTION =
  'Notes on building Giftro: rendering, performance incidents, and how the minting flow works.'

const BLOG_PATH = '/blogs'

const trimSlash = (value: string) => value.replace(/\/+$/, '')

const xml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')

const postUrl = (site: string, id: string) => `${trimSlash(site)}${BLOG_PATH}/${encodeURIComponent(id)}`

const newestDate = (posts: readonly BlogPostLike[]): Date | null =>
  posts.reduce<Date | null>(
    (newest, post) => (newest === null || post.data.date > newest ? post.data.date : newest),
    null,
  )

export function buildRssFeed(posts: readonly BlogPostLike[], options: FeedOptions): string {
  const site = trimSlash(options.site)
  const title = options.title ?? FEED_TITLE
  const description = options.description ?? FEED_DESCRIPTION
  const latest = newestDate(posts)

  const items = posts.map((post) => {
    const url = postUrl(site, post.id)
    const lines = [
      '    <item>',
      `      <title>${xml(post.data.title)}</title>`,
      `      <link>${xml(url)}</link>`,
      `      <guid isPermaLink="true">${xml(url)}</guid>`,
      `      <pubDate>${post.data.date.toUTCString()}</pubDate>`,
      `      <dc:creator>${xml(post.data.author)}</dc:creator>`,
      `      <description>${xml(post.data.description)}</description>`,
      ...post.data.tags.map((tag) => `      <category>${xml(tag)}</category>`),
      '    </item>',
    ]
    return lines.join('\n')
  })

  const channel = [
    '  <channel>',
    `    <title>${xml(title)}</title>`,
    `    <link>${xml(`${site}${BLOG_PATH}`)}</link>`,
    `    <description>${xml(description)}</description>`,
    `    <language>${xml(options.language ?? 'en')}</language>`,
    ...(latest ? [`    <lastBuildDate>${latest.toUTCString()}</lastBuildDate>`] : []),
    `    <atom:link href="${xml(`${site}${options.feedPath}`)}" rel="self" type="application/rss+xml" />`,
    ...items,
    '  </channel>',
  ]

  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">\n' +
    channel.join('\n') +
    '\n</rss>\n'
  )
}

export function buildJsonFeed(posts: readonly BlogPostLike[], options: FeedOptions): string {
  const site = trimSlash(options.site)

  const feed = {
    version: 'https://jsonfeed.org/version/1.1',
    title: options.title ?? FEED_TITLE,
    home_page_url: `${site}${BLOG_PATH}`,
    feed_url: `${site}${options.feedPath}`,
    description: options.description ?? FEED_DESCRIPTION,
    language: options.language ?? 'en',
    items: posts.map((post) => ({
      id: postUrl(site, post.id),
      url: postUrl(site, post.id),
      title: post.data.title,
      summary: post.data.description,
      date_published: post.data.date.toISOString(),
      author: { name: post.data.author },
      tags: [...post.data.tags],
    })),
  }

  return `${JSON.stringify(feed, null, 2)}\n`
}
