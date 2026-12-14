// The API surface on disk, shared by the OpenAPI contract test and the
// reference-document generator so the two cannot drift on what "a route" is.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head']

export function routeFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return routeFiles(path)
    return entry.isFile() && entry.name.endsWith('.ts') ? [path] : []
  })
}

/** `profile/[handle].ts` -> `/api/profile/{handle}`; `index.ts` -> its directory. */
export function routePath(file, apiDir) {
  const segments = file
    .slice(apiDir.length + 1)
    .replace(/\.ts$/, '')
    .split('/')
  if (segments.at(-1) === 'index') segments.pop()
  return (
    '/api/' +
    segments.map((segment) => segment.replace(/\[(?:\.\.\.)?([^\]]+)\]/g, '{$1}')).join('/')
  )
}

export function exportedMethods(file) {
  const source = readFileSync(file, 'utf8')
  return [...source.matchAll(/^export const (GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\b/gm)].map(
    (match) => match[1].toLowerCase(),
  )
}

export function routeInventory(apiDir) {
  return routeFiles(apiDir).map((file) => ({
    file,
    path: routePath(file, apiDir),
    methods: exportedMethods(file),
  }))
}

/**
 * Surfaces that exist on purpose but are outside the OpenAPI skeleton, which
 * documents only the public JSON API. `docs/api.md` covers them. Grouped by
 * prefix rather than listed file by file: a new admin route is still admin.
 */
export const OUT_OF_SCOPE = [
  { prefix: '/api/account/', reason: 'wallet-session account settings, documented in docs/api.md' },
  { prefix: '/api/admin/', reason: 'Cloudflare Access-gated admin API' },
  { prefix: '/api/aura/', reason: 'Aura account linking, authenticated' },
  { prefix: '/api/badge/', reason: 'badge claims, disputes and pending claims' },
  { prefix: '/api/block', reason: 'block list write' },
  { prefix: '/api/event/', reason: 'event RSVP and check-in' },
  { prefix: '/api/endorsement/', reason: 'endorsement hide/delete, authenticated (F-090)' },
  { prefix: '/api/feedback', reason: 'feedback widget beacon' },
  { prefix: '/api/featured', reason: 'public featured-placement strip (F-106)' },
  { prefix: '/api/invites/', reason: 'invite-code status' },
  { prefix: '/api/newsletter/', reason: 'double opt-in newsletter flows (F-049, F-110), operator notes in docs/deployment.md §12.6' },
  { prefix: '/api/links', reason: 'short-link management, authenticated (F-105)' },
  { prefix: '/api/metadata/badge/', reason: 'badge metadata artifact' },
  { prefix: '/api/notifications', reason: 'notification inbox and preferences' },
  { prefix: '/api/og/', reason: 'binary Open Graph image, documented in docs/api.md' },
  { prefix: '/api/org/', reason: 'org console, authenticated' },
  { prefix: '/api/profile/{handle}/endorsements', reason: 'endorsement wall write (F-090)' },
  { prefix: '/api/recovery/', reason: 'email magic-link recovery' },
  { prefix: '/api/referrals', reason: 'referral attribution summary, authenticated (F-103)' },
  { prefix: '/api/report', reason: 'trust-and-safety report' },
  { prefix: '/api/saved-searches', reason: 'saved searches, authenticated' },
  { prefix: '/api/themes', reason: 'theme ownership and pending purchases, authenticated (F-107)' },
  { prefix: '/api/upload', reason: 'multipart upload, documented in docs/api.md' },
  { prefix: '/api/vouch', reason: 'VOTE budget, contests and purchases' },
  { prefix: '/api/subscription', reason: 'org plan entitlements and payment, authenticated (F-108)' },
  { prefix: '/api/waitlist', reason: 'launch waitlist capture (F-114)' },
  { prefix: '/api/widget/', reason: 'binary SVG badge widget (F-111)' },
]

export function outOfScopeReason(path) {
  return OUT_OF_SCOPE.find(
    (entry) =>
      path === entry.prefix ||
      path.startsWith(entry.prefix.endsWith('/') ? entry.prefix : `${entry.prefix}/`),
  )?.reason
}
