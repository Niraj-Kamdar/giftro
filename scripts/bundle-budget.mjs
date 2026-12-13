#!/usr/bin/env bun
// Bundle-size budget for the built client output.
//
// `astro build` writes every browser chunk to `dist/client/_astro`. Nothing
// stops one import from quietly pulling a wallet stack (or a second AG Grid)
// into an entry chunk, so this walks the output, gzip-sizes each file, and
// fails when a single file or the whole client bundle outgrows the numbers
// below. Run it after `bun run build`: `bun run budget`.
//
// Thresholds measured on the build of 2026-12-13 (the commit that added this
// script), after splitting AG Grid out of the admin entry:
//
//   largest file   205.7 kB gz  ProfileGrid (AG Grid, only fetched when the
//                               PROFILES tab opens)
//   largest CSS     10.9 kB gz  Base.B-aQgU1n.css
//   client total  2117.8 kB gz  every .js and .css file in dist/client/_astro
//
// Both budgets are ~15% over those numbers: enough room for ordinary feature
// growth and dependency patches, not enough for a whole framework to land in
// one chunk unnoticed. The regression that motivated this check (wrapping
// /app in WalletProvider on the critical path, 2.9 MB) would have tripped the
// per-file limit more than ten times over.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

/** Largest single .js or .css file, gzipped. */
const MAX_FILE_KB = 240
/** Every .js and .css file in the client output, gzipped and summed. */
const MAX_TOTAL_KB = 2450

const CLIENT_DIR = 'dist/client/_astro'
const TOP_N = 15

let files
try {
  files = readdirSync(CLIENT_DIR).filter((name) => /\.(?:js|css)$/.test(name))
} catch {
  console.error(`bundle-budget: no ${CLIENT_DIR} directory. Run \`bun run build\` first.`)
  process.exit(1)
}

if (files.length === 0) {
  console.error(`bundle-budget: ${CLIENT_DIR} has no .js or .css files. Run \`bun run build\` first.`)
  process.exit(1)
}

const sizes = files
  .map((name) => {
    const raw = readFileSync(join(CLIENT_DIR, name))
    return { name, raw: raw.length, gz: gzipSync(raw, { level: 9 }).length }
  })
  .sort((a, b) => b.gz - a.gz)

const kb = (bytes) => bytes / 1024
const totalGz = sizes.reduce((sum, file) => sum + file.gz, 0)
const overFile = sizes.filter((file) => kb(file.gz) > MAX_FILE_KB)
const overTotal = kb(totalGz) > MAX_TOTAL_KB

console.log(`Largest client files (gzipped, budget ${MAX_FILE_KB} kB each):\n`)
for (const file of sizes.slice(0, TOP_N)) {
  const over = kb(file.gz) > MAX_FILE_KB
  console.log(
    `${over ? 'OVER ' : '     '}${kb(file.gz).toFixed(1).padStart(8)} kB gz  ` +
      `${kb(file.raw).toFixed(1).padStart(8)} kB raw  ${file.name}`,
  )
}

console.log(
  `\nTotal: ${kb(totalGz).toFixed(1)} kB gz / ${sizes.length} files ` +
    `(budget ${MAX_TOTAL_KB} kB)`,
)

if (overFile.length > 0) {
  console.error(`\n${overFile.length} file(s) over the ${MAX_FILE_KB} kB per-file budget:`)
  for (const file of overFile) console.error(`  ${kb(file.gz).toFixed(1)} kB gz  ${file.name}`)
}
if (overTotal) {
  console.error(`\nTotal client JS+CSS is ${kb(totalGz).toFixed(1)} kB gz, over the ${MAX_TOTAL_KB} kB budget.`)
}

if (overFile.length > 0 || overTotal) {
  process.exit(1)
}

console.log('Within budget.')
