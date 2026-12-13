import { describe, expect, it } from 'vitest'
import {
  buildProfileJsonFeed,
  buildProfileRssFeed,
  type ProfileFeedItem,
} from '../../src/lib/feed/profiles'

const item = (handle: string, updatedAt = '2026-12-13T12:00:00.000Z'): ProfileFeedItem => ({
  handle,
  displayName: handle.charAt(0).toUpperCase() + handle.slice(1),
  title: 'BUILDER',
  bio: `Bio of ${handle}`,
  kind: 'USER',
  updatedAt,
})

const options = { site: 'https://giftro.fun', feedPath: '/profiles/rss.xml' }

describe('buildProfileRssFeed', () => {
  it('emits a valid RSS 2.0 envelope with one item per profile', () => {
    const rss = buildProfileRssFeed([item('niraj'), item('ploy')], options)

    expect(rss.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true)
    expect(rss).toContain('<rss version="2.0"')
    expect(rss).toContain(
      '<atom:link href="https://giftro.fun/profiles/rss.xml" rel="self" type="application/rss+xml" />',
    )
    expect(rss.match(/<item>/g)).toHaveLength(2)
    expect(rss).toContain('<link>https://giftro.fun/niraj</link>')
    expect(rss).toContain('<title>Niraj (@niraj)</title>')
    expect(rss).toContain('<pubDate>Sun, 13 Dec 2026 12:00:00 GMT</pubDate>')
    expect(rss).toContain('<category>USER</category>')
  })

  it('takes lastBuildDate from the newest item', () => {
    const rss = buildProfileRssFeed(
      [item('new', '2026-12-13T12:00:00.000Z'), item('old', '2026-01-01T00:00:00.000Z')],
      options,
    )
    expect(rss).toContain('<lastBuildDate>Sun, 13 Dec 2026 12:00:00 GMT</lastBuildDate>')
  })

  it('escapes XML in names, bios and titles', () => {
    const entry = item('a-b')
    entry.displayName = 'A & B <C> "quoted"'
    entry.bio = "It's <fine> & dandy"

    const rss = buildProfileRssFeed([entry], options)

    expect(rss).toContain('A &amp; B &lt;C&gt; &quot;quoted&quot;')
    expect(rss).toContain('It&apos;s &lt;fine&gt; &amp; dandy')
    expect(rss).not.toContain('A & B <C>')
  })

  it('falls back to title, then a kind sentence, when there is no bio', () => {
    const titled = { ...item('niraj'), bio: null }
    expect(buildProfileRssFeed([titled], options)).toContain('<description>BUILDER</description>')

    const bare = { ...item('superteam-th'), bio: null, title: null, kind: 'ORG' as const }
    expect(buildProfileRssFeed([bare], options)).toContain(
      '<description>An organisation on Giftro.</description>',
    )
  })

  it('omits lastBuildDate and items when the directory is empty', () => {
    const rss = buildProfileRssFeed([], options)

    expect(rss).toContain('<channel>')
    expect(rss).not.toContain('<lastBuildDate>')
    expect(rss).not.toContain('<item>')
  })

  it('omits pubDate for an unparseable timestamp rather than emitting Invalid Date', () => {
    const rss = buildProfileRssFeed([item('niraj', 'not-a-date')], options)
    expect(rss).not.toContain('<pubDate>')
    expect(rss).not.toContain('Invalid Date')
    expect(rss).not.toContain('<lastBuildDate>')
  })
})

describe('buildProfileJsonFeed', () => {
  it('serialises the JSON Feed 1.1 shape', () => {
    const feed = JSON.parse(
      buildProfileJsonFeed([item('niraj')], { ...options, feedPath: '/profiles/feed.json' }),
    )

    expect(feed.version).toBe('https://jsonfeed.org/version/1.1')
    expect(feed.home_page_url).toBe('https://giftro.fun')
    expect(feed.feed_url).toBe('https://giftro.fun/profiles/feed.json')
    expect(feed.items).toHaveLength(1)
    expect(feed.items[0]).toEqual({
      id: 'https://giftro.fun/niraj',
      url: 'https://giftro.fun/niraj',
      title: 'Niraj (@niraj)',
      summary: 'Bio of niraj',
      date_modified: '2026-12-13T12:00:00.000Z',
      _giftro: { kind: 'USER' },
    })
  })

  it('drops date_modified for an unparseable timestamp', () => {
    const feed = JSON.parse(buildProfileJsonFeed([item('niraj', 'nope')], options))
    expect(feed.items[0]).not.toHaveProperty('date_modified')
  })

  it('is an empty item list, not an error, when nothing is claimed', () => {
    const feed = JSON.parse(buildProfileJsonFeed([], options))
    expect(feed.items).toEqual([])
  })
})
