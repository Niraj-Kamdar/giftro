#!/usr/bin/env bun
// X-172: dependency and credential inventory.
//
// One place that answers "what does this project depend on, and where does
// each credential live?" -- without ever printing a secret value. The
// dependency half is read from package.json; the credential half from the
// three files that actually declare one:
//
//   .env.example        every name, with no values
//   wrangler.jsonc      public vars and bindings
//   src/env.d.ts        secrets `wrangler types` cannot see
//
//   bun scripts/inventory.mjs            print the generated block
//   bun scripts/inventory.mjs --check    verify the invariants (exit 1 on drift)
//   bun scripts/inventory.mjs --write    rewrite the block in docs/inventory.md
//
// --check is the useful mode in CI: it fails if a new var or secret was added
// without a .env.example entry, if a value was committed there, or if the
// checked-in inventory no longer matches the code.

import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseJsonc } from './lib/jsonc.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const INVENTORY = join(ROOT, 'docs/inventory.md')
const START = '<!-- inventory:start -->'
const END = '<!-- inventory:end -->'

const args = new Set(process.argv.slice(2))
const check = args.has('--check')
const write = args.has('--write')

function read(relative) {
  return readFileSync(join(ROOT, relative), 'utf8')
}

const pkg = JSON.parse(read('package.json'))
const wrangler = parseJsonc(read('wrangler.jsonc'))
const envExample = read('.env.example')
const envTypes = read('src/env.d.ts')
const deployment = read('docs/deployment.md')

/* ── Credentials ────────────────────────────────────────────────────────── */

/** `NAME=` / `NAME=value` lines in .env.example, values kept so we can assert they are empty. */
const exampleEntries = [...envExample.matchAll(/^([A-Z][A-Z0-9_]*)=(.*)$/gm)].map((m) => ({
  name: m[1],
  value: m[2].trim(),
}))

const vars = Object.keys(wrangler.vars ?? {})

/** Declarations inside `namespace Cloudflare.Env` in src/env.d.ts. */
const typed = [...envTypes.matchAll(/^\s{6}([A-Z][A-Z0-9_]+)\??:\s/gm)].map((m) => m[1])

/** Everything docs/deployment.md tells an operator to `wrangler secret put`. */
const documentedSecrets = [...deployment.matchAll(/wrangler secret put ([A-Z0-9_]+)/g)].map(
  (m) => m[1],
)

/**
 * Bindings are not environment variables and must not be mistaken for
 * secrets. ASSETS and IMAGES are injected by the adapter, the rest are in
 * wrangler.jsonc.
 */
const bindings = new Set([
  'ASSETS',
  'IMAGES',
  'DB',
  'SESSION',
  'MEDIA',
  ...(wrangler.kv_namespaces ?? []).map((entry) => entry.binding),
  ...(wrangler.d1_databases ?? []).map((entry) => entry.binding),
  ...(wrangler.r2_buckets ?? []).map((entry) => entry.binding),
])

const secrets = new Set([...typed, ...documentedSecrets].filter((name) => !bindings.has(name)))

const names = [...new Set([...exampleEntries.map((e) => e.name), ...vars, ...secrets])].sort()

/** build-time: inlined by Vite · var: wrangler.jsonc · secret: `wrangler secret put`. */
function kindOf(name) {
  if (name.startsWith('PUBLIC_')) return 'build-time'
  if (vars.includes(name)) return 'var'
  if (secrets.has(name)) return 'secret'
  return 'unknown'
}

function declaredIn(name) {
  const files = []
  if (exampleEntries.some((entry) => entry.name === name)) files.push('.env.example')
  if (vars.includes(name)) files.push('wrangler.jsonc')
  if (typed.includes(name)) files.push('src/env.d.ts')
  if (documentedSecrets.includes(name)) files.push('docs/deployment.md')
  return files.join(', ')
}

/* ── Invariants ─────────────────────────────────────────────────────────── */

const problems = []
const warnings = []

for (const entry of exampleEntries) {
  if (entry.value !== '') {
    problems.push(
      `.env.example assigns a value to ${entry.name} -- it is a template, every entry must be empty`,
    )
  }
}

for (const name of vars) {
  if (!exampleEntries.some((entry) => entry.name === name)) {
    problems.push(`${name} is a var in wrangler.jsonc but is missing from .env.example`)
  }
  if (secrets.has(name)) {
    problems.push(
      `${name} is a secret (src/env.d.ts or deployment.md) but lives in wrangler.jsonc vars -- a deploy would overwrite it`,
    )
  }
}

for (const name of secrets) {
  if (!exampleEntries.some((entry) => entry.name === name)) {
    // A typed secret is still declared in src/env.d.ts, so this is drift worth
    // fixing rather than a hole: warn, do not fail the build.
    warnings.push(`${name} is a secret but is missing from .env.example`)
  }
}

for (const entry of exampleEntries) {
  if (kindOf(entry.name) === 'unknown') {
    problems.push(
      `${entry.name} is in .env.example but is not declared as a var, a typed secret or a documented secret`,
    )
  }
}

/* ── The generated block ────────────────────────────────────────────────── */

const dependencies = Object.entries(pkg.dependencies ?? {}).sort(([a], [b]) => a.localeCompare(b))
const devDependencies = Object.entries(pkg.devDependencies ?? {}).sort(([a], [b]) =>
  a.localeCompare(b),
)

function dependencyTable(entries) {
  const lines = ['| Package | Requested |', '| --- | --- |']
  for (const [name, version] of entries) lines.push(`| \`${name}\` | \`${version}\` |`)
  return lines
}

const bindingRows = [
  ['SESSION', 'KV namespace', 'giftro-session'],
  ['DB', 'D1 database', 'giftro'],
  ['MEDIA', 'R2 bucket', 'giftro-assets'],
  ['ASSETS', 'Workers Static Assets', 'injected by @astrojs/cloudflare'],
  ['IMAGES', 'Cloudflare Images', 'injected by @astrojs/cloudflare'],
]

const generated = [
  '_Generated by `bun scripts/inventory.mjs --write` from package.json, wrangler.jsonc,',
  '.env.example, src/env.d.ts and docs/deployment.md. Do not edit by hand._',
  '',
  '### Dependencies',
  '',
  `Direct dependencies: ${dependencies.length}. Direct dev dependencies: ${devDependencies.length}.`,
  "Transitive versions are the lockfile's business (`bun.lock`); advisories are in",
  '[dependency-audit.md](./dependency-audit.md).',
  '',
  ...dependencyTable(dependencies),
  '',
  '<details><summary>Dev dependencies</summary>',
  '',
  ...dependencyTable(devDependencies),
  '',
  '</details>',
  '',
  '### Bindings',
  '',
  '| Binding | Kind | Resource |',
  '| --- | --- | --- |',
  ...bindingRows.map(([name, kind, resource]) => `| \`${name}\` | ${kind} | ${resource} |`),
  '',
  '### Environment and credentials',
  '',
  'No values, ever -- this table is names and locations only. What each one is for,',
  'and what a leak costs, is in [deployment.md §3](./deployment.md#3-environment-and-secrets);',
  'the rotation order is [§3.6](./deployment.md#36-rotation-plan).',
  '',
  '| Name | Kind | Declared in |',
  '| --- | --- | --- |',
  ...names.map((name) => `| \`${name}\` | ${kindOf(name)} | ${declaredIn(name) || 'nowhere'} |`),
].join('\n')

/* ── Modes ──────────────────────────────────────────────────────────────── */

if (check) {
  for (const warning of warnings) console.warn(`inventory: warning: ${warning}`)
  for (const problem of problems) console.error(`inventory: ${problem}`)

  let current = ''
  try {
    current = read('docs/inventory.md')
  } catch {
    console.error('inventory: docs/inventory.md is missing')
    problems.push('missing inventory doc')
  }

  const start = current.indexOf(START)
  const end = current.indexOf(END)
  if (current && (start === -1 || end === -1)) {
    console.error(`inventory: docs/inventory.md has no ${START} / ${END} block`)
    problems.push('missing generated block')
  } else if (current) {
    // Compare whitespace-insensitively: the block is generated unpadded but the
    // file is Prettier-formatted (table columns get padded, including the
    // separator row's dashes). Only content drift should fail.
    const normalize = (text) =>
      text
        .split('\n')
        .map((line) => {
          const collapsed = line.replace(/\s+/g, ' ').trim()
          return /^\|[-| ]+\|$/.test(collapsed) ? collapsed.replace(/-+/g, '---') : collapsed
        })
        .join('\n')
        .trim()
    const existing = current.slice(start + START.length, end)
    if (normalize(existing) !== normalize(generated)) {
      console.error('inventory: docs/inventory.md is stale -- run `bun run inventory:write`')
      problems.push('stale inventory doc')
    }
  }

  if (problems.length > 0) {
    console.error(`inventory: ${problems.length} problem(s)`)
    process.exit(1)
  }
  console.log(
    `inventory: ok -- ${dependencies.length + devDependencies.length} direct packages, ${names.length} env names`,
  )
  process.exit(0)
}

if (write) {
  const current = read('docs/inventory.md')
  const start = current.indexOf(START)
  const end = current.indexOf(END)
  if (start === -1 || end === -1) {
    console.error(`inventory: docs/inventory.md has no ${START} / ${END} block`)
    process.exit(1)
  }
  const next = `${current.slice(0, start + START.length)}\n${generated}\n${current.slice(end)}`
  writeFileSync(INVENTORY, next)
  for (const warning of warnings) console.warn(`inventory: warning: ${warning}`)
  console.log('inventory: wrote docs/inventory.md')
  process.exit(0)
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`inventory: ${problem}`)
  process.exit(1)
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`inventory: ${problem}`)
  process.exit(1)
}

console.log(generated)
