import { describe, expect, it } from 'vitest'
import { buildJsonFeed, buildRssFeed } from '../../src/lib/blog/feed'
import { filterPublished, sortPostsByDate } from '../../src/lib/blog/posts'

type TestPost = {
  id: string
  body?: string
  data: {
    title: string
    description: string
    date: Date
    author: string
    tags: string[]
  }
}

const post = (id: string, date: string, tags: string[] = []): TestPost => ({
  id,
  body: '',
  data: { title: `Title ${id}`, description: `Description ${id}`, date: new Date(date), author: 'Niraj Kamdar', tags },
})

const options = { site: 'https://giftro.fun', feedPath: '/blogs/rss.xml' }

const publishedSet = () =>
  sortPostsByDate(
    filterPublished(
      [post('1-live', '2026-08-25', ['astro', 'seo']), post('2-draft', '2026-08-26', ['astro'])],
      [
        { slug: '1-live', published: true },
        { slug: '2-draft', published: false },
      ],
    ),
  )

describe('buildRssFeed', () => {
  it('includes published posts and excludes unpublished ones', () => {
    const rss = buildRssFeed(publishedSet(), options)

    expect(rss).toContain('https://giftro.fun/blogs/1-live')
    expect(rss).toContain('Title 1-live')
    expect(rss).not.toContain('https://giftro.fun/blogs/2-draft')
    expect(rss).not.toContain('Title 2-draft')
  })

  it('emits a valid RSS 2.0 envelope with a self link and item metadata', () => {
    const rss = buildRssFeed(publishedSet(), options)

    expect(rss.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true)
    expect(rss).toContain('<rss version="2.0"')
    expect(rss).toContain('<atom:link href="https://giftro.fun/blogs/rss.xml" rel="self"')
    expect(rss).toContain('<pubDate>Tue, 25 Aug 2026 00:00:00 GMT</pubDate>')
    expect(rss).toContain('<category>astro</category>')
    expect(rss.match(/<item>/g)).toHaveLength(1)
  })

  it('escapes XML in titles and descriptions', () => {
    const entry = post('1-live', '2026-08-25')
    entry.data.title = 'A & B <C> "quoted"'
    entry.data.description = "It's <fine> & dandy"

    const rss = buildRssFeed([entry], options)

    expect(rss).toContain('A &amp; B &lt;C&gt; &quot;quoted&quot;')
    expect(rss).toContain('It&apos;s &lt;fine&gt; &amp; dandy')
    expect(rss).not.toContain('A & B <C>')
  })

  it('omits lastBuildDate and items when there is nothing published', () => {
    const rss = buildRssFeed([], options)

    expect(rss).toContain('<channel>')
    expect(rss).not.toContain('<lastBuildDate>')
    expect(rss).not.toContain('<item>')
  })
})

describe('buildJsonFeed', () => {
  it('includes published posts and excludes unpublished ones', () => {
    const feed = JSON.parse(buildJsonFeed(publishedSet(), { ...options, feedPath: '/blogs/feed.json' }))

    expect(feed.version).toBe('https://jsonfeed.org/version/1.1')
    expect(feed.feed_url).toBe('https://giftro.fun/blogs/feed.json')
    expect(feed.items).toHaveLength(1)
    expect(feed.items[0].url).toBe('https://giftro.fun/blogs/1-live')
    expect(feed.items[0].tags).toEqual(['astro', 'seo'])
    expect(feed.items[0].author).toEqual({ name: 'Niraj Kamdar' })
  })

  it('serialises dates as ISO instants', () => {
    const feed = JSON.parse(buildJsonFeed(publishedSet(), options))
    expect(feed.items[0].date_published).toBe('2026-08-25T00:00:00.000Z')
  })
})
