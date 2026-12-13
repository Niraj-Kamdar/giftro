#!/usr/bin/env bun
// X-113: a small load test for the two read paths that carry the product --
// profile search and a sheet read. A script, not a service: fixed concurrency,
// a fixed duration, and a pass/fail line.
//
//   bun scripts/load-test.mjs
//   bun scripts/load-test.mjs --base http://localhost:4321 --duration 15
//   bun scripts/load-test.mjs --only search --concurrency 8 --p95 150
//   bun scripts/load-test.mjs --json
//
// It needs a running server. For a local one:
//
//   bun run dev          # http://localhost:4321
//   bun run seed         # creates demo-dev, so the profile scenario is a 200
//
// Default thresholds are local-dev sanity checks, not an SLO:
//
//   p95 latency   <= 300 ms   (a read on local D1 should be far under this)
//   error rate    <= 1%      (non-2xx or a network failure)
//
// Override with --p95 and --max-error-rate for a staging target. Both are
// reported per scenario, and the process exits 1 when either is exceeded or a
// scenario completed no requests at all.

import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    base: { type: 'string', default: process.env.GIFTRO_BASE_URL ?? 'http://localhost:4321' },
    profile: { type: 'string', default: 'demo-dev' },
    search: { type: 'string', default: 'giftro' },
    duration: { type: 'string', default: '10' },
    concurrency: { type: 'string', default: '4' },
    // Per worker, between requests. The public read paths are rate-limited
    // (search: 60/min), so a paced run is how you measure the database rather
    // than the limiter: effective rps = concurrency * 1000 / delay.
    delay: { type: 'string', default: '0' },
    p95: { type: 'string', default: '300' },
    'max-error-rate': { type: 'string', default: '0.01' },
    only: { type: 'string' },
    json: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
})

if (values.help) {
  console.log(`Usage: bun scripts/load-test.mjs [options]

  --base <url>            server to hit (default http://localhost:4321)
  --profile <handle>      sheet to read (default demo-dev)
  --search <query>        search term (default giftro)
  --duration <seconds>    measured window per scenario (default 10)
  --concurrency <n>       parallel requests per scenario (default 4)
  --delay <ms>            pause per worker between requests (default 0);
                          effective rps = concurrency * 1000 / delay
  --p95 <ms>              p95 threshold (default 300)
  --max-error-rate <0-1>  error-rate threshold (default 0.01)
  --only <search|profile> run one scenario
  --json                  machine-readable output
  -h, --help`)
  process.exit(0)
}

const durationMs = Number(values.duration) * 1000
const concurrency = Number(values.concurrency)
const delayMs = Number(values.delay)
const p95Threshold = Number(values.p95)
const maxErrorRate = Number(values['max-error-rate'])

for (const [name, value, valid] of [
  ['duration', durationMs, Number.isFinite(durationMs) && durationMs > 0],
  ['concurrency', concurrency, Number.isInteger(concurrency) && concurrency > 0],
  ['delay', delayMs, Number.isFinite(delayMs) && delayMs >= 0],
  ['p95', p95Threshold, Number.isFinite(p95Threshold) && p95Threshold > 0],
  ['max-error-rate', maxErrorRate, Number.isFinite(maxErrorRate) && maxErrorRate >= 0 && maxErrorRate <= 1],
]) {
  if (!valid) {
    console.error(`load-test: --${name} got an invalid value: ${value}`)
    process.exit(2)
  }
}
if (values.only && !['search', 'profile'].includes(values.only)) {
  console.error(`load-test: --only must be search or profile, got ${values.only}`)
  process.exit(2)
}

const base = values.base.replace(/\/+$/, '')
const scenarios = [
  {
    name: 'search',
    url: `${base}/api/search?q=${encodeURIComponent(values.search)}&pageSize=8`,
  },
  {
    name: 'profile',
    url: `${base}/${encodeURIComponent(values.profile)}`,
  },
].filter((scenario) => !values.only || scenario.name === values.only)

async function hit(url) {
  const started = performance.now()
  try {
    const response = await fetch(url, {
      headers: { accept: 'application/json, text/html;q=0.9' },
      signal: AbortSignal.timeout(10_000),
    })
    // Read the body: a response is not finished until it is consumed, and an
    // unconsumed one would make the next request open a new connection.
    await response.arrayBuffer()
    return { ms: performance.now() - started, status: response.status }
  } catch {
    return { ms: performance.now() - started, status: 0 }
  }
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[index]
}

async function runScenario(name, url) {
  // One round of warm-up outside the window: on a dev server the first hit
  // pays for route compilation, which is not what this measures.
  await Promise.all(Array.from({ length: Math.min(concurrency, 5) }, () => hit(url)))

  const latencies = []
  const statuses = new Map()
  const deadline = performance.now() + durationMs

  async function worker() {
    while (performance.now() < deadline) {
      const result = await hit(url)
      latencies.push(result.ms)
      statuses.set(result.status, (statuses.get(result.status) ?? 0) + 1)
      if (delayMs > 0 && performance.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, delayMs))
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, worker))

  const sorted = [...latencies].sort((a, b) => a - b)
  const errors = [...statuses.entries()]
    .filter(([status]) => status < 200 || status >= 300)
    .reduce((sum, [, count]) => sum + count, 0)

  const result = {
    scenario: name,
    requests: latencies.length,
    rps: Number((latencies.length / (durationMs / 1000)).toFixed(1)),
    p50: Number(percentile(sorted, 50).toFixed(1)),
    p95: Number(percentile(sorted, 95).toFixed(1)),
    p99: Number(percentile(sorted, 99).toFixed(1)),
    max: Number((sorted.at(-1) ?? 0).toFixed(1)),
    errorRate: latencies.length === 0 ? 1 : Number((errors / latencies.length).toFixed(4)),
    statuses: Object.fromEntries([...statuses.entries()].sort(([a], [b]) => a - b)),
  }

  result.ok = result.requests > 0 && result.p95 <= p95Threshold && result.errorRate <= maxErrorRate
  return result
}

const results = []
for (const scenario of scenarios) results.push(await runScenario(scenario.name, scenario.url))

if (values.json) {
  console.log(JSON.stringify({ target: base, durationMs, concurrency, delayMs, thresholds: { p95: p95Threshold, maxErrorRate }, results }, null, 2))
} else {
  console.log(
    `target ${base} · ${concurrency} concurrent · ${delayMs > 0 ? `${delayMs}ms delay · ` : ''}${durationMs / 1000}s per scenario` +
      ` · thresholds p95 <= ${p95Threshold} ms, errors <= ${(maxErrorRate * 100).toFixed(1)}%\n`,
  )
  console.log(
    ['scenario', 'reqs', 'rps', 'p50', 'p95', 'p99', 'max', 'errors', 'result']
      .map((heading) => heading.padEnd(9))
      .join(''),
  )
  for (const result of results) {
    console.log(
      [
        result.scenario,
        result.requests,
        result.rps,
        `${result.p50}ms`,
        `${result.p95}ms`,
        `${result.p99}ms`,
        `${result.max}ms`,
        `${(result.errorRate * 100).toFixed(1)}%`,
        result.ok ? 'PASS' : 'FAIL',
      ]
        .map((cell) => String(cell).padEnd(9))
        .join(''),
    )
    console.log(`         statuses ${JSON.stringify(result.statuses)}`)
  }
}

process.exit(results.every((result) => result.ok) ? 0 : 1)
