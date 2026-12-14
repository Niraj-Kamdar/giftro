/**
 * F-099: the generated API reference is part of the build, not a one-off.
 *
 * These tests pin the three properties that make it trustworthy: the real spec
 * and route inventory validate, the checked-in document is exactly what the
 * generator would write now, and the validator actually rejects a broken spec
 * (a generator that renders anything is worse than no generator).
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseYaml } from '../../scripts/lib/mini-yaml.mjs'
import { routeInventory } from '../../scripts/lib/api-surface.mjs'
import {
  OUT_PATH,
  SPEC_PATH,
  auditRoutes,
  buildReference,
  renderApiReference,
  validateSpec,
} from '../../scripts/generate-api-docs.mjs'

const API_DIR = join(import.meta.dirname, '../../src/pages/api')
const spec = () => parseYaml(readFileSync(SPEC_PATH, 'utf8'))

describe('API reference generator (F-099)', () => {
  it('accepts the real spec and the real route inventory', () => {
    expect(validateSpec(spec())).toEqual([])
    expect(auditRoutes(spec(), routeInventory(API_DIR))).toEqual([])
  })

  it('keeps docs/api-reference.md in sync with docs/openapi.yaml', async () => {
    // If this fails, run `bun run docs:api` and commit the result.
    expect(readFileSync(OUT_PATH, 'utf8')).toBe(await buildReference())
  })

  it('rejects a spec missing an operationId, a ref or a declared tag', () => {
    const broken = spec()
    delete broken.paths['/api/search'].get.operationId
    broken.paths['/api/search'].get.tags = ['Nope']
    broken.components.schemas.BrokenRef = { $ref: '#/components/schemas/DoesNotExist' }

    const problems = validateSpec(broken).join('\n')
    expect(problems).toMatch(/no operationId/)
    expect(problems).toMatch(/undeclared tag Nope/)
    expect(problems).toMatch(/missing component/)
  })

  it('flags a route file the spec neither documents nor scopes out', () => {
    const routes = [
      ...routeInventory(API_DIR),
      { file: '/tmp/zzz.ts', path: '/api/zzz-not-documented', methods: ['get'] },
    ]
    expect(auditRoutes(spec(), routes).join('\n')).toContain('/api/zzz-not-documented')
  })

  it('renders every documented operation and schema', () => {
    const document = renderApiReference(spec())
    expect(document).toContain('### `GET /api/search`')
    expect(document).toContain('### <a id="schema-profile"></a> `Profile`')
    expect(document).toContain('## Authentication')
    expect(document).toContain('## Servers')
  })
})
