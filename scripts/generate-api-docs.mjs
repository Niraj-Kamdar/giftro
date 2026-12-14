#!/usr/bin/env bun
// Generate docs/api-reference.md from docs/openapi.yaml (F-099).
//
//   bun scripts/generate-api-docs.mjs            write the reference
//   bun scripts/generate-api-docs.mjs --check    fail if the checked-in file is stale
//   bun scripts/generate-api-docs.mjs --dry-run  print it, write nothing
//
// The script is also the spec's validator: it fails on a structurally invalid
// document, on a `$ref` that does not resolve, on a path placeholder without a
// parameter -- and on a route file that the spec neither documents nor lists as
// deliberately out of scope (scripts/lib/api-surface.mjs). A generator that
// happily renders a broken spec would make the drift invisible, which is the
// opposite of the point.
//
// The YAML parser is the repository's own subset (scripts/lib/mini-yaml.mjs):
// no new dependency, and it throws rather than silently mis-parsing.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import prettier from 'prettier'
import { parseYaml } from './lib/mini-yaml.mjs'
import { outOfScopeReason, routeInventory } from './lib/api-surface.mjs'

const ROOT = join(import.meta.dirname, '..')
export const SPEC_PATH = join(ROOT, 'docs/openapi.yaml')
export const OUT_PATH = join(ROOT, 'docs/api-reference.md')
const API_DIR = join(ROOT, 'src/pages/api')

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head'])

/* ── $refs ─────────────────────────────────────────────────────────────── */

function refParts(ref) {
  const match = /^#\/components\/([^/]+)\/(.+)$/.exec(ref)
  return match ? { section: match[1], name: match[2] } : null
}

export function refTarget(spec, ref) {
  const parts = refParts(ref)
  return parts ? spec.components?.[parts.section]?.[parts.name] : undefined
}

/** Follows a chain of `$ref`s; a leaf with no `$ref` is returned as-is. */
function resolve(spec, node) {
  let current = node
  const seen = new Set()
  while (current && typeof current === 'object' && typeof current.$ref === 'string') {
    if (seen.has(current.$ref)) throw new Error(`circular $ref ${current.$ref}`)
    seen.add(current.$ref)
    current = refTarget(spec, current.$ref)
  }
  return current
}

/* ── Validation ───────────────────────────────────────────────────────── */

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Everything the generator relies on, checked explicitly. Returns a list of
 * human-readable problems, empty when the document is usable.
 */
export function validateSpec(spec) {
  const problems = []

  if (!isObject(spec)) return ['the document is not a mapping']
  if (typeof spec.openapi !== 'string' || !/^3\.\d+\.\d+$/.test(spec.openapi)) {
    problems.push('`openapi` must be a 3.x.y version string')
  }
  if (!isObject(spec.info) || !spec.info.title || !spec.info.version) {
    problems.push('`info` needs a title and a version')
  }

  const tags = new Set()
  if (spec.tags !== undefined) {
    if (!Array.isArray(spec.tags)) problems.push('`tags` must be a sequence')
    else {
      for (const tag of spec.tags) {
        if (!isObject(tag) || typeof tag.name !== 'string' || tag.name === '') {
          problems.push('every tag needs a name')
          continue
        }
        if (tags.has(tag.name)) problems.push(`duplicate tag ${tag.name}`)
        tags.add(tag.name)
      }
    }
  }

  const schemes = new Set(Object.keys(spec.components?.securitySchemes ?? {}))

  if (!isObject(spec.paths) || Object.keys(spec.paths).length === 0) {
    problems.push('`paths` must be a non-empty mapping')
    return problems
  }

  const operationIds = new Set()

  for (const [path, item] of Object.entries(spec.paths)) {
    if (!path.startsWith('/')) problems.push(`path ${path} does not start with /`)
    if (!isObject(item)) {
      problems.push(`path ${path} is not a mapping`)
      continue
    }

    const pathParameters = Array.isArray(item.parameters) ? item.parameters : []
    const operations = Object.entries(item).filter(([key]) => HTTP_METHODS.has(key))
    if (operations.length === 0) problems.push(`path ${path} has no operation`)

    for (const [method, op] of operations) {
      const label = `${method.toUpperCase()} ${path}`
      if (!isObject(op)) {
        problems.push(`${label} is not a mapping`)
        continue
      }
      if (typeof op.operationId !== 'string' || op.operationId === '') {
        problems.push(`${label} has no operationId`)
      } else if (operationIds.has(op.operationId)) {
        problems.push(`${label} reuses operationId ${op.operationId}`)
      } else {
        operationIds.add(op.operationId)
      }

      if (!Array.isArray(op.tags) || op.tags.length === 0) {
        problems.push(`${label} has no tag`)
      } else {
        for (const tag of op.tags) {
          if (!tags.has(tag)) problems.push(`${label} uses undeclared tag ${tag}`)
        }
      }

      if (!isObject(op.responses) || Object.keys(op.responses).length === 0) {
        problems.push(`${label} has no responses`)
      } else {
        for (const [status, response] of Object.entries(op.responses)) {
          if (!/^(\d{3}|default)$/.test(status)) {
            problems.push(`${label} has an invalid response status ${status}`)
          }
          const resolved = resolve(spec, response)
          if (!isObject(resolved) || typeof resolved.description !== 'string') {
            problems.push(`${label} response ${status} has no description`)
          }
        }
      }

      const parameters = [...pathParameters, ...(Array.isArray(op.parameters) ? op.parameters : [])]
      const declared = new Map()
      for (const parameter of parameters) {
        const resolved = resolve(spec, parameter)
        if (!isObject(resolved) || typeof resolved.name !== 'string' || !resolved.in) {
          problems.push(`${label} has a parameter without a name or location`)
          continue
        }
        declared.set(`${resolved.in}:${resolved.name}`, resolved)
        if (resolved.in === 'path' && resolved.required !== true) {
          problems.push(`${label} path parameter ${resolved.name} is not required`)
        }
      }
      for (const match of path.matchAll(/\{([^}]+)\}/g)) {
        if (!declared.has(`path:${match[1]}`)) {
          problems.push(`${label} does not declare path parameter ${match[1]}`)
        }
      }

      if (op.security !== undefined) {
        if (!Array.isArray(op.security)) problems.push(`${label} security is not a sequence`)
        else {
          for (const requirement of op.security) {
            for (const scheme of Object.keys(requirement ?? {})) {
              if (!schemes.has(scheme))
                problems.push(`${label} uses unknown security scheme ${scheme}`)
            }
          }
        }
      }

      if (op.requestBody !== undefined) {
        const body = resolve(spec, op.requestBody)
        if (!isObject(body) || !isObject(body.content) || Object.keys(body.content).length === 0) {
          problems.push(`${label} requestBody has no content`)
        }
      }
    }
  }

  // Every $ref anywhere in the document must land on a component that exists.
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (!isObject(node)) return
    if (typeof node.$ref === 'string') {
      if (!refParts(node.$ref)) problems.push(`unsupported $ref ${node.$ref}`)
      else if (refTarget(spec, node.$ref) === undefined) {
        problems.push(`$ref ${node.$ref} names a missing component`)
      }
    }
    for (const value of Object.values(node)) walk(value)
  }
  walk(spec)

  return problems
}

/**
 * The route inventory against the spec: documented operations must exist on
 * disk, and every route file is documented or deliberately out of scope.
 */
export function auditRoutes(spec, routes) {
  const problems = []
  const documented = new Map()

  for (const [path, item] of Object.entries(spec.paths ?? {})) {
    documented.set(path, new Set(Object.keys(item).filter((key) => HTTP_METHODS.has(key))))
  }

  for (const route of routes) {
    const methods = documented.get(route.path)
    if (!methods) {
      if (!outOfScopeReason(route.path)) {
        problems.push(
          `${route.path} is not in the spec and not listed as out of scope ` +
            `(scripts/lib/api-surface.mjs)`,
        )
      }
      continue
    }
    for (const method of route.methods) {
      if (!methods.has(method)) {
        problems.push(`${method.toUpperCase()} ${route.path} is exported but not documented`)
      }
    }
  }

  for (const [path, methods] of documented) {
    const route = routes.find((candidate) => candidate.path === path)
    if (!route) {
      problems.push(`${path} is documented but has no route file`)
      continue
    }
    for (const method of methods) {
      if (!route.methods.includes(method)) {
        problems.push(`${method.toUpperCase()} ${path} is documented but not exported`)
      }
    }
  }

  return problems
}

/* ── Rendering ───────────────────────────────────────────────────────── */

const escapeCell = (value) =>
  String(value ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\s*\n\s*/g, ' ')
    .trim()

const anchor = (name) => `schema-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`

function linkRef(ref) {
  const parts = refParts(ref)
  if (!parts) return `\`${ref}\``
  if (parts.section === 'schemas') return `[\`${parts.name}\`](#${anchor(parts.name)})`
  return `\`${parts.name}\``
}

/** One-line type summary for a schema, with constraints that change meaning. */
export function schemaType(schema, depth = 0) {
  if (!schema) return 'any'
  if (depth > 4) return '…'
  if (schema.$ref) return linkRef(schema.$ref)

  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : []
  let out = types.length > 0 ? types.join(' | ') : ''

  if (schema.oneOf) {
    out = `one of ${schema.oneOf.map((entry) => schemaType(entry, depth + 1)).join(' | ')}`
  } else if (schema.allOf) {
    out = `all of ${schema.allOf.map((entry) => schemaType(entry, depth + 1)).join(' + ')}`
  } else if (!out && schema.properties) {
    out = 'object'
  } else if (!out && schema.items) {
    out = 'array'
  } else if (!out) {
    out = 'any'
  }

  if (schema.format) out += ` (${schema.format})`
  if (schema.items) out += ` of ${schemaType(schema.items, depth + 1)}`
  if (schema.enum) out += ` · enum ${schema.enum.map((value) => `\`${value}\``).join(', ')}`
  if (schema.const !== undefined) out += ` · = \`${schema.const}\``
  if (schema.default !== undefined) out += ` · default \`${JSON.stringify(schema.default)}\``
  if (schema.minimum !== undefined) out += ` · min ${schema.minimum}`
  if (schema.maximum !== undefined) out += ` · max ${schema.maximum}`
  if (schema.minLength !== undefined) out += ` · minLength ${schema.minLength}`
  if (schema.maxLength !== undefined) out += ` · maxLength ${schema.maxLength}`
  if (schema.pattern) out += ` · pattern \`${schema.pattern}\``
  return out
}

function securityLabel(op, spec) {
  const security = op.security ?? spec.security
  if (security === undefined) return 'none'
  if (Array.isArray(security) && security.length === 0) return 'none (optional)'
  return security.flatMap((requirement) => Object.keys(requirement ?? {})).join(' or ')
}

function renderParameters(spec, parameters) {
  if (parameters.length === 0) return []
  const lines = ['| Name | In | Required | Description | Schema |', '|---|---|---|---|---|']
  for (const parameter of parameters) {
    const resolved = resolve(spec, parameter)
    if (!isObject(resolved)) continue
    lines.push(
      `| \`${resolved.name}\` | ${resolved.in} | ${resolved.required ? 'yes' : 'no'} | ` +
        `${escapeCell(resolved.description)} | ${escapeCell(schemaType(resolved.schema))} |`,
    )
  }
  return [...lines, '']
}

function renderRequestBody(spec, requestBody) {
  const body = resolve(spec, requestBody)
  if (!isObject(body) || !isObject(body.content)) return []
  const lines = [`**Request body**${body.required ? ' (required)' : ''}`, '']
  for (const [type, media] of Object.entries(body.content)) {
    lines.push(`- \`${type}\` → ${schemaType(media?.schema)}`)
  }
  return [...lines, '']
}

function renderResponses(spec, responses) {
  const lines = ['| Status | Meaning | Body |', '|---|---|---|']
  for (const [status, response] of Object.entries(responses)) {
    const resolved = resolve(spec, response)
    const bodies = Object.values(resolved?.content ?? {})
      .map((media) => schemaType(media?.schema))
      .join(', ')
    lines.push(`| \`${status}\` | ${escapeCell(resolved?.description)} | ${escapeCell(bodies)} |`)
  }
  return [...lines, '']
}

function renderOperation(spec, path, method, op) {
  const lines = [`### \`${method.toUpperCase()} ${path}\``, '']
  if (op.summary) lines.push(`**${op.summary}**`, '')

  const meta = [`\`${op.operationId}\``, `auth: ${securityLabel(op, spec)}`]
  if (op.tags?.length) meta.push(`tags: ${op.tags.join(', ')}`)
  lines.push(meta.join(' · '), '')

  if (op.description) lines.push(op.description.trimEnd(), '')

  const parameters = [
    ...(Array.isArray(spec.paths[path].parameters) ? spec.paths[path].parameters : []),
    ...(Array.isArray(op.parameters) ? op.parameters : []),
  ]
  lines.push(...renderParameters(spec, parameters))
  if (op.requestBody) lines.push(...renderRequestBody(spec, op.requestBody))
  if (op.responses) lines.push(...renderResponses(spec, op.responses))

  return lines
}

function renderSchema(spec, name, schema) {
  const lines = [`### <a id="${anchor(name)}"></a> \`${name}\``, '']
  if (schema.description) lines.push(schema.description.trimEnd(), '')

  lines.push(`Type: ${schemaType(schema)}`, '')
  if (Array.isArray(schema.required) && schema.required.length > 0) {
    lines.push(`Required: ${schema.required.map((key) => `\`${key}\``).join(', ')}`, '')
  }

  const rows = []
  const collect = (prefix, node, depth) => {
    const resolved = node?.$ref ? refTarget(spec, node.$ref) : node
    if (!resolved || depth > 3) return
    if (resolved.properties) {
      for (const [key, child] of Object.entries(resolved.properties)) {
        const path = prefix ? `${prefix}.${key}` : key
        rows.push([path, schemaType(child), child?.description])
        // A $ref has its own section; expanding it here would repeat Profile
        // under every schema that mentions it.
        if (!child?.$ref) collect(path, child, depth + 1)
      }
    } else if (resolved.items) {
      collect(`${prefix}[]`, resolved.items, depth + 1)
    }
  }
  collect('', schema, 0)

  if (rows.length > 0) {
    lines.push('| Property | Type | Description |', '|---|---|---|')
    for (const [path, type, description] of rows) {
      lines.push(`| \`${path}\` | ${escapeCell(type)} | ${escapeCell(description)} |`)
    }
    lines.push('')
  }

  return lines
}

export function renderApiReference(spec) {
  const lines = [
    '# Giftro API reference',
    '',
    '<!-- Generated from docs/openapi.yaml by `bun run docs:api`. Do not edit by',
    '     hand: change the spec and regenerate. `--check` fails when this is stale. -->',
    '',
    `**${spec.info.title}** v${spec.info.version} · OpenAPI ${spec.openapi}`,
    '',
  ]

  if (spec.info.description) lines.push(spec.info.description.trimEnd(), '')

  if (Array.isArray(spec.servers) && spec.servers.length > 0) {
    lines.push('## Servers', '', '| URL | Description |', '|---|---|')
    for (const server of spec.servers) {
      lines.push(`| \`${server.url}\` | ${escapeCell(server.description)} |`)
    }
    lines.push('')
  }

  const schemes = spec.components?.securitySchemes ?? {}
  if (Object.keys(schemes).length > 0) {
    lines.push(
      '## Authentication',
      '',
      '| Scheme | Type | Where | Description |',
      '|---|---|---|---|',
    )
    for (const [name, scheme] of Object.entries(schemes)) {
      const where =
        scheme.in === 'header'
          ? `header \`${scheme.name}\``
          : scheme.in
            ? `${scheme.in} \`${scheme.name}\``
            : scheme.scheme
              ? `${scheme.scheme} \`${scheme.bearerFormat ?? ''}\``.trim()
              : '—'
      lines.push(
        `| \`${name}\` | ${scheme.type} | ${escapeCell(where)} | ${escapeCell(scheme.description)} |`,
      )
    }
    lines.push('')
  }

  const tagList = Array.isArray(spec.tags) ? spec.tags : []
  const operationsByTag = new Map(tagList.map((tag) => [tag.name, []]))
  const untagged = []

  for (const [path, item] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(item)) {
      if (!HTTP_METHODS.has(method)) continue
      const tag = op.tags?.[0]
      if (tag && operationsByTag.has(tag)) operationsByTag.get(tag).push({ path, method, op })
      else untagged.push({ path, method, op })
    }
  }

  lines.push('## Contents', '')
  for (const [tag, operations] of operationsByTag) {
    lines.push(
      `- [${tag}](#${tag.toLowerCase().replace(/[^a-z0-9]+/g, '-')}) (${operations.length})`,
    )
  }
  if (untagged.length > 0) lines.push(`- [Other](#other) (${untagged.length})`)
  lines.push('- [Schemas](#schemas)', '')

  for (const tag of tagList) {
    lines.push(`## ${tag.name}`, '')
    if (tag.description) lines.push(tag.description.trimEnd(), '')
    for (const { path, method, op } of operationsByTag.get(tag.name)) {
      lines.push(...renderOperation(spec, path, method, op))
    }
  }

  if (untagged.length > 0) {
    lines.push('## Other', '')
    for (const { path, method, op } of untagged) {
      lines.push(...renderOperation(spec, path, method, op))
    }
  }

  const schemas = spec.components?.schemas ?? {}
  if (Object.keys(schemas).length > 0) {
    lines.push('## Schemas', '')
    for (const [name, schema] of Object.entries(schemas)) {
      lines.push(...renderSchema(spec, name, schema))
    }
  }

  return `${lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd()}\n`
}

/* ── Entry point ─────────────────────────────────────────────────────── */

/**
 * Reads the real spec and routes, throws with every problem listed, and
 * returns the document Prettier-formatted (the repo's Markdown is formatted,
 * and a generated file that `prettier --check` rejects would be rewritten by
 * the pre-commit hook and then fail its own staleness test).
 */
export async function buildReference() {
  const spec = parseYaml(readFileSync(SPEC_PATH, 'utf8'))
  const problems = [...validateSpec(spec), ...auditRoutes(spec, routeInventory(API_DIR))]
  if (problems.length > 0) {
    throw new Error(
      `docs/openapi.yaml is not usable:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`,
    )
  }
  return prettier.format(renderApiReference(spec), { parser: 'markdown', printWidth: 100 })
}

async function main(argv) {
  const check = argv.includes('--check')
  const dryRun = argv.includes('--dry-run')

  let document
  try {
    document = await buildReference()
  } catch (error) {
    console.error(`api docs: ${error instanceof Error ? error.message : error}`)
    process.exit(1)
  }

  if (dryRun) {
    process.stdout.write(document)
    return
  }

  if (check) {
    const current = existsSync(OUT_PATH) ? readFileSync(OUT_PATH, 'utf8') : ''
    if (current !== document) {
      console.error('api docs: docs/api-reference.md is stale. Run `bun run docs:api`.')
      process.exit(1)
    }
    console.log('api docs: docs/api-reference.md is up to date.')
    return
  }

  writeFileSync(OUT_PATH, document)
  console.log(`api docs: wrote ${OUT_PATH.slice(ROOT.length + 1)} (${document.length} bytes)`)
}

if (import.meta.main) await main(process.argv.slice(2))
