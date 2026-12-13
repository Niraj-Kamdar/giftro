/**
 * Profile feeds (F-120): RSS 2.0 and JSON Feed over the public directory.
 *
 * The blog feeds are the model, and this is the same split: the builders are
 * pure string/object functions, the route does the D1 read. What differs is
 * the selection --
 *
 *   - **Claimed only** (`owner_id IS NOT NULL`). An ownerless row is an
 *     approved-org draft or a pre-auth profile nobody has signed in to; a feed
 *     that announced it would be advertising a sheet its owner never made.
 *   - **Recently updated**, newest first. `updated_at` moves on every profile
 *     or quest write, so this is "recently claimed or edited", which is what a
 *     reader of a people feed wants.
 *
 * A handle is not a slug: it is already `[a-z0-9-]`, so the sheet URL is the
 * handle as stored (normalisation happened at claim time) and needs no
 * escaping beyond the XML text escape.
 */

import type { ProfileKind } from '../validation/profile'

export type ProfileFeedItem = {
  handle: string
  displayName: string
  title: string | null
  bio: string | null
  kind: ProfileKind
  /** ISO instant of the last profile or quest write. */
  updatedAt: string
}

/** Enough to feel alive, small enough that one feed request is one page. */
export const PROFILE_FEED_LIMIT = 50

type ProfileFeedRow = {
  handle: string
  display_name: string
  title: string | null
  bio: string | null
  kind: string
  updated_at: string
}

/**
 * The feed's read. `handle` breaks updated_at ties so the order is total and
 * the feed is stable between requests.
 */
export async function listProfileFeedItems(
  db: D1Database,
  limit = PROFILE_FEED_LIMIT,
): Promise<ProfileFeedItem[]> {
  const { results } = await db
    .prepare(
      `SELECT handle, display_name, title, bio, kind, updated_at
         FROM profile
        WHERE owner_id IS NOT NULL
        ORDER BY updated_at DESC, handle ASC
        LIMIT ?`,
    )
    .bind(limit)
    .all<ProfileFeedRow>()

  return results.map((row) => ({
    handle: row.handle,
    displayName: row.display_name,
    title: row.title,
    bio: row.bio,
    kind: row.kind === 'ORG' ? 'ORG' : 'USER',
    updatedAt: row.updated_at,
  }))
}

export type ProfileFeedOptions = {
  /** Origin only, e.g. `https://giftro.fun`. */
  site: string
  /** Path of the feed itself, for the self link. */
  feedPath: string
  title?: string
  description?: string
  language?: string
}

export const PROFILE_FEED_TITLE = 'Giftro Profiles'
export const PROFILE_FEED_DESCRIPTION =
  'Recently claimed and updated profiles on Giftro: builders, creators and the organisations that back them.'

const trimSlash = (value: string) => value.replace(/\/+$/, '')

const xml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')

const sheetUrl = (site: string, handle: string) => `${trimSlash(site)}/${handle}`

/** `null` for a date that cannot be parsed, so one bad row cannot emit `Invalid Date`. */
const parseDate = (value: string): Date | null => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

const newestDate = (items: readonly ProfileFeedItem[]): Date | null =>
  items.reduce<Date | null>((newest, item) => {
    const date = parseDate(item.updatedAt)
    if (!date) return newest
    return newest === null || date > newest ? date : newest
  }, null)

const summary = (item: ProfileFeedItem): string =>
  item.bio ?? item.title ?? `${item.kind === 'ORG' ? 'An organisation' : 'A builder'} on Giftro.`

export function buildProfileRssFeed(
  items: readonly ProfileFeedItem[],
  options: ProfileFeedOptions,
): string {
  const site = trimSlash(options.site)
  const title = options.title ?? PROFILE_FEED_TITLE
  const description = options.description ?? PROFILE_FEED_DESCRIPTION
  const latest = newestDate(items)

  const entries = items.map((item) => {
    const url = sheetUrl(site, item.handle)
    const date = parseDate(item.updatedAt)
    const lines = [
      '    <item>',
      `      <title>${xml(`${item.displayName} (@${item.handle})`)}</title>`,
      `      <link>${xml(url)}</link>`,
      `      <guid isPermaLink="true">${xml(url)}</guid>`,
      ...(date ? [`      <pubDate>${date.toUTCString()}</pubDate>`] : []),
      `      <category>${xml(item.kind)}</category>`,
      `      <description>${xml(summary(item))}</description>`,
      '    </item>',
    ]
    return lines.join('\n')
  })

  const channel = [
    '  <channel>',
    `    <title>${xml(title)}</title>`,
    `    <link>${xml(site)}</link>`,
    `    <description>${xml(description)}</description>`,
    `    <language>${xml(options.language ?? 'en')}</language>`,
    ...(latest ? [`    <lastBuildDate>${latest.toUTCString()}</lastBuildDate>`] : []),
    `    <atom:link href="${xml(`${site}${options.feedPath}`)}" rel="self" type="application/rss+xml" />`,
    ...entries,
    '  </channel>',
  ]

  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">\n' +
    channel.join('\n') +
    '\n</rss>\n'
  )
}

export function buildProfileJsonFeed(
  items: readonly ProfileFeedItem[],
  options: ProfileFeedOptions,
): string {
  const site = trimSlash(options.site)

  const feed = {
    version: 'https://jsonfeed.org/version/1.1',
    title: options.title ?? PROFILE_FEED_TITLE,
    home_page_url: site,
    feed_url: `${site}${options.feedPath}`,
    description: options.description ?? PROFILE_FEED_DESCRIPTION,
    language: options.language ?? 'en',
    items: items.map((item) => ({
      id: sheetUrl(site, item.handle),
      url: sheetUrl(site, item.handle),
      title: `${item.displayName} (@${item.handle})`,
      summary: summary(item),
      ...(parseDate(item.updatedAt) ? { date_modified: item.updatedAt } : {}),
      // A JSON Feed extension field: the leading underscore is the spec's
      // namespace for exactly this, and it keeps the kind out of `tags`,
      // which readers render as topics.
      _giftro: { kind: item.kind },
    })),
  }

  return `${JSON.stringify(feed, null, 2)}\n`
}
