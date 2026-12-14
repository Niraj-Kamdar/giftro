/**
 * The OpenAPI document and the routes on disk must not drift apart.
 *
 * X-111: a contract test generated from `docs/openapi.yaml` against the route
 * inventory. It is deliberately a *shape* test -- it reads the spec and the
 * route files, never boots a route or a Worker -- so it is fast, runs in the
 * unit project, and still fails the moment one of these happens:
 *
 *   - a documented path or method has no route file behind it;
 *   - a route file under a documented path grows a method the spec omits;
 *   - a new API route appears without being documented or consciously listed
 *     as out of scope below;
 *   - a `$ref` names a component that does not exist;
 *   - an operation loses its `operationId`, its responses or a declared tag.
 *
 * The YAML is read with a small line scanner rather than a YAML dependency.
 * That is enough for a shape test on a file the repo controls, and it keeps
 * this test from pinning a parser version. `docs/openapi.yaml` is the
 * source of truth for what is documented; the allowlist at the bottom is the
 * source of truth for what is deliberately not.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { METHODS, outOfScopeReason, routeInventory } from '../../scripts/lib/api-surface.mjs'

const ROOT = join(import.meta.dirname, '../..')
const API_DIR = join(ROOT, 'src/pages/api')
const SPEC = readFileSync(join(ROOT, 'docs/openapi.yaml'), 'utf8')
const SPEC_LINES = SPEC.split('\n')

const METHOD_SET: ReadonlySet<string> = new Set(METHODS)

/* ── The spec, as much of it as the shape test needs ───────────────────── */

type Operation = { path: string; method: string; block: string[] }
type PathEntry = { path: string; lines: string[]; operations: Operation[] }

function readPaths(): Map<string, PathEntry> {
  const paths = new Map<string, PathEntry>()
  let currentPath: PathEntry | null = null
  let currentOp: Operation | null = null
  let inPaths = false

  for (const line of SPEC_LINES) {
    if (/^paths:/.test(line)) {
      inPaths = true
      continue
    }
    if (inPaths && /^components:/.test(line)) break
    if (!inPaths) continue

    const pathMatch = /^ {2}(\/\S+):\s*$/.exec(line)
    if (pathMatch) {
      currentPath = { path: pathMatch[1], lines: [], operations: [] }
      paths.set(currentPath.path, currentPath)
      currentOp = null
      continue
    }
    if (!currentPath) continue

    currentPath.lines.push(line)

    const opMatch = /^ {4}([a-z]+):\s*$/.exec(line)
    if (opMatch && METHOD_SET.has(opMatch[1])) {
      currentOp = { path: currentPath.path, method: opMatch[1], block: [] }
      currentPath.operations.push(currentOp)
      continue
    }
    // Any other key at the path level closes the operation block.
    if (/^ {4}\S/.test(line)) {
      currentOp = null
      continue
    }
    if (currentOp) currentOp.block.push(line)
  }

  return paths
}

const PATHS = readPaths()

/** The text of one `components.<section>` block, at its 2-space indent. */
function componentBlock(section: string): string {
  const start = SPEC_LINES.indexOf(`  ${section}:`)
  if (start === -1) return ''
  let end = SPEC_LINES.length
  for (let i = start + 1; i < SPEC_LINES.length; i += 1) {
    // The next component section starts at the same indent.
    if (/^ {2}\S/.test(SPEC_LINES[i])) {
      end = i
      break
    }
  }
  return SPEC_LINES.slice(start + 1, end).join('\n')
}

function componentNames(section: string): Set<string> {
  return new Set(
    [...componentBlock(section).matchAll(/^ {4}([A-Za-z0-9_.-]+):/gm)].map((match) => match[1]),
  )
}

const COMPONENTS: Record<string, Set<string>> = {
  schemas: componentNames('schemas'),
  responses: componentNames('responses'),
  parameters: componentNames('parameters'),
  securitySchemes: componentNames('securitySchemes'),
}

/** Component parameter id -> the actual parameter name it declares. */
function componentParameterNames(): Map<string, string> {
  const names = new Map<string, string>()
  let current: string | null = null
  for (const line of componentBlock('parameters').split('\n')) {
    const entry = /^ {4}([A-Za-z0-9_.-]+):/.exec(line)
    if (entry) {
      current = entry[1]
      continue
    }
    const name = /^ {6}name: (\S+)/.exec(line)
    if (name && current) names.set(current, name[1])
  }
  return names
}

const PARAMETER_NAMES = componentParameterNames()

const DECLARED_TAGS = new Set(
  [...SPEC.slice(SPEC.indexOf('tags:'), SPEC.indexOf('paths:')).matchAll(/^ {2}- name: (.+)$/gm)]
    .map((match) => match[1].trim()),
)

/* ── The routes on disk ────────────────────────────────────────────────── */

const ROUTES = routeInventory(API_DIR)

/* ── The contract ─────────────────────────────────────────────────────── */

describe('OpenAPI contract vs the route inventory', () => {
  it('reads a non-empty spec and route list, so nothing passes vacuously', () => {
    expect(PATHS.size).toBeGreaterThan(20)
    expect(ROUTES.length).toBeGreaterThan(50)
  })

  it('backs every documented operation with a route file that exports it', () => {
    const missing: string[] = []

    for (const entry of PATHS.values()) {
      const route = ROUTES.find((candidate) => candidate.path === entry.path)
      if (!route) {
        missing.push(`${entry.path} has no route file`)
        continue
      }
      for (const operation of entry.operations) {
        if (!route.methods.includes(operation.method)) {
          missing.push(`${operation.method.toUpperCase()} ${entry.path} is documented but not exported`)
        }
      }
    }

    expect(missing).toEqual([])
  })

  it('documents every method a documented route exports', () => {
    const undocumented: string[] = []
    for (const route of ROUTES) {
      const entry = PATHS.get(route.path)
      if (!entry) continue
      const documented = new Set(entry.operations.map((operation) => operation.method))
      for (const method of route.methods) {
        if (!documented.has(method)) {
          undocumented.push(`${method.toUpperCase()} ${route.path} is exported but not documented`)
        }
      }
    }
    expect(undocumented).toEqual([])
  })

  it('accounts for every route file: documented, or listed as out of scope', () => {
    const unexplained = ROUTES.filter(
      (route) => !PATHS.has(route.path) && !outOfScopeReason(route.path),
    ).map((route) => `${route.path} (${route.file.slice(ROOT.length + 1)})`)

    expect(
      unexplained,
      'Document the route in docs/openapi.yaml, or add its surface to OUT_OF_SCOPE in this test.',
    ).toEqual([])
  })

  it('resolves every $ref to a component that exists', () => {
    const broken: string[] = []
    for (const match of SPEC.matchAll(/\$ref: '#\/components\/([A-Za-z]+)\/([^']+)'/g)) {
      const [, section, name] = match
      if (!COMPONENTS[section]?.has(name)) broken.push(`#/components/${section}/${name}`)
    }
    expect(broken).toEqual([])
  })

  it('gives every operation an operationId, a response and a declared tag', () => {
    const problems: string[] = []
    const operationIds = new Set<string>()

    for (const entry of PATHS.values()) {
      for (const operation of entry.operations) {
        const label = `${operation.method.toUpperCase()} ${entry.path}`
        const block = operation.block.join('\n')

        const operationId = /^ {6}operationId: (\S+)/m.exec(block)?.[1]
        if (!operationId) problems.push(`${label} has no operationId`)
        else if (operationIds.has(operationId)) problems.push(`duplicate operationId ${operationId}`)
        else operationIds.add(operationId)

        if (!/^ {6}responses:/m.test(block) || !/^ {8}['"]?\d{3}['"]?:/m.test(block)) {
          problems.push(`${label} has no response`)
        }

        const tags = /^ {6}tags: \[([^\]]*)\]/m.exec(block)?.[1] ?? ''
        for (const tag of tags.split(',').map((value) => value.trim()).filter(Boolean)) {
          if (!DECLARED_TAGS.has(tag)) problems.push(`${label} uses undeclared tag ${tag}`)
        }
      }
    }

    expect(problems).toEqual([])
  })

  it('declares every path placeholder as a parameter', () => {
    const problems: string[] = []

    for (const entry of PATHS.values()) {
      const declared = new Set<string>()
      const block = entry.lines.join('\n')

      for (const match of block.matchAll(/^ +- name: (\S+)/gm)) declared.add(match[1])
      for (const match of block.matchAll(/#\/components\/parameters\/([A-Za-z0-9_.-]+)/g)) {
        const name = PARAMETER_NAMES.get(match[1])
        if (name) declared.add(name)
        else problems.push(`${entry.path} references unknown parameter ${match[1]}`)
      }

      for (const match of entry.path.matchAll(/\{([^}]+)\}/g)) {
        if (!declared.has(match[1])) problems.push(`${entry.path} does not declare {${match[1]}}`)
      }
    }

    expect(problems).toEqual([])
  })
})
