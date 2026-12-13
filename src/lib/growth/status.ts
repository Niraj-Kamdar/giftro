/**
 * F-113: what the status page is allowed to say.
 *
 * It is not a live status page and does not pretend to be one: there is no
 * probe in this repo writing state anywhere, so a green dot would be invented.
 * What it can honestly show is the contract -- the surfaces the uptime
 * workflow probes and the answer that counts as healthy -- plus the services
 * those probes exercise. The source of truth is .github/workflows/uptime.yml,
 * and docs/deployment.md §9 explains what a failure means.
 */

export type StatusProbe = {
  /** Path on the deployment. */
  surface: string
  /** The exact HTTP status that counts as healthy, as the probe asserts it. */
  expected: string
  /** Why that answer, and what a different one would mean. */
  meaning: string
}

export const STATUS_PROBES: readonly StatusProbe[] = [
  {
    surface: '/',
    expected: '200',
    meaning: 'the landing page is served',
  },
  {
    surface: '/api/search?q=giftro',
    expected: '200',
    meaning: 'the API answers and D1 can be read',
  },
  {
    surface: '/api/auth/session',
    expected: '401',
    meaning: 'the API is up and the session gate refuses an anonymous caller',
  },
  {
    surface: '/api/mint/quote',
    expected: '200',
    meaning: 'minting is configured and the SOL/USD price feed answers',
  },
] as const

export type StatusService = {
  name: string
  role: string
  /** What "up" means for it, in words rather than a live value. */
  healthy: string
}

export const STATUS_SERVICES: readonly StatusService[] = [
  {
    name: 'WEB',
    role: 'Astro on Cloudflare Workers',
    healthy: 'pages are served; / answers 200',
  },
  {
    name: 'API',
    role: 'the same Worker, /api/*',
    healthy: 'search answers 200; an anonymous session read answers 401',
  },
  {
    name: 'D1',
    role: 'profiles, quests, badges, the ledger',
    healthy: 'reads answer; a failed write rolls back rather than half-committing',
  },
  {
    name: 'SOLANA RPC',
    role: 'mint verification (DAS)',
    healthy: 'the configured endpoint answers getAsset; the public endpoints do not',
  },
  {
    name: 'PRICE FEED',
    role: 'Pyth SOL/USD for mint quotes',
    healthy: '/api/mint/quote answers 200 with a price',
  },
] as const

/**
 * Where the probe runs and what an alert looks like. Kept here so the page and
 * its test agree on the same sentence.
 */
export const STATUS_PROBE_SOURCE = '.github/workflows/uptime.yml'
export const STATUS_PROBE_CADENCE = 'every 15 minutes from GitHub Actions'
