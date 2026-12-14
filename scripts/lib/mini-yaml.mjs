// A YAML subset parser, enough for docs/openapi.yaml and nothing more.
//
// The spec is a repository-controlled document using mappings, sequences,
// flow sequences, quoted scalars and `|` block scalars. A full YAML parser
// would be another dependency for a build step that reads one file, so this
// handles exactly that subset and throws on anything it does not understand --
// a silent mis-parse of the spec would produce a wrong reference document,
// which is worse than failing.

/** Split a flow value on commas, ignoring commas inside quotes and brackets. */
function splitFlow(text) {
  const parts = []
  let current = ''
  let quote = null
  let depth = 0

  for (const char of text) {
    if (quote) {
      current += char
      if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      current += char
      continue
    }
    if (char === '[' || char === '{') depth += 1
    if (char === ']' || char === '}') depth -= 1
    if (char === ',' && depth === 0) {
      parts.push(current)
      current = ''
      continue
    }
    current += char
  }
  if (current.trim() !== '') parts.push(current)
  return parts
}

export function parseScalar(text) {
  const value = text.trim()
  if (value === '') return null
  if (value === '[]') return []
  if (value === '{}') return {}

  if (value.startsWith('[') && value.endsWith(']')) {
    return splitFlow(value.slice(1, -1)).map(parseScalar)
  }
  if (value.startsWith('{') && value.endsWith('}')) {
    const object = {}
    for (const entry of splitFlow(value.slice(1, -1))) {
      const colon = entry.indexOf(':')
      if (colon === -1) throw new Error(`flow mapping entry without a colon: ${entry}`)
      object[String(parseScalar(entry.slice(0, colon)))] = parseScalar(entry.slice(colon + 1))
    }
    return object
  }

  if (value.startsWith('"') && value.endsWith('"') && value.length > 1) {
    // The spec's double-quoted scalars are JSON strings; reuse JSON's escapes.
    try {
      return JSON.parse(value)
    } catch {
      return value.slice(1, -1)
    }
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length > 1) {
    return value.slice(1, -1).replace(/''/g, "'")
  }

  if (value === 'null' || value === '~') return null
  if (value === 'true') return true
  if (value === 'false') return false
  if (/^-?\d+$/.test(value)) return Number(value)
  if (/^-?\d+\.\d+$/.test(value)) return Number(value)
  return value
}

/** The first `key:` outside quotes, where the colon ends a key. */
function splitEntry(text) {
  let quote = null
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === ':' && (index === text.length - 1 || /\s/.test(text[index + 1]))) {
      return {
        key: String(parseScalar(text.slice(0, index))),
        rest: text.slice(index + 1).trim(),
      }
    }
  }
  return null
}

export function parseYaml(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  let index = 0

  const blank = (line) => line.trim() === ''
  const indentOf = (line) => line.length - line.trimStart().length
  const fail = (message, line) => {
    throw new Error(`YAML line ${line + 1}: ${message}`)
  }

  function skipBlank() {
    while (index < lines.length && blank(lines[index])) index += 1
  }

  function parseNode(indent) {
    skipBlank()
    if (index >= lines.length) return null
    const line = lines[index]
    if (indentOf(line) < indent) return null
    return line.trimStart().startsWith('- ')
      ? parseSequence(indentOf(line))
      : parseMapping(indentOf(line))
  }

  function parseBlockScalar(header, parentIndent) {
    const folded = header.startsWith('>')
    const chomp = header.includes('-') ? 'strip' : header.includes('+') ? 'keep' : 'clip'
    const explicit = /\d/.exec(header)?.[0]
    const collected = []
    let blockIndent = explicit ? parentIndent + Number(explicit) : null

    while (index < lines.length) {
      const line = lines[index]
      if (blank(line)) {
        collected.push('')
        index += 1
        continue
      }
      const indent = indentOf(line)
      if (indent <= parentIndent) break
      if (blockIndent === null) blockIndent = indent
      if (indent < blockIndent) break
      collected.push(line.slice(blockIndent))
      index += 1
    }

    const trailing = []
    while (collected.length > 0 && collected[collected.length - 1] === '') {
      trailing.push(collected.pop())
    }

    let out
    if (!folded) {
      out = collected.join('\n')
    } else {
      // Folded: a newline between two non-blank lines becomes a space.
      out = ''
      for (const line of collected) {
        if (line === '') out += '\n'
        else out += out.endsWith('\n') || out === '' ? line : ` ${line}`
      }
    }

    if (chomp === 'clip' && collected.length > 0) out += '\n'
    if (chomp === 'keep') out += '\n'.repeat(trailing.length + (collected.length > 0 ? 1 : 0))
    return out
  }

  function parseValue(rest, parentIndent) {
    if (rest === '') {
      skipBlank()
      if (index < lines.length && indentOf(lines[index]) > parentIndent) {
        return parseNode(indentOf(lines[index]))
      }
      return null
    }
    if (rest.startsWith('|') || rest.startsWith('>')) return parseBlockScalar(rest, parentIndent)
    return parseScalar(rest)
  }

  function parseMapping(indent, initial = null) {
    const result = initial ?? {}
    while (true) {
      skipBlank()
      if (index >= lines.length) break
      const line = lines[index]
      const currentIndent = indentOf(line)
      if (currentIndent < indent) break
      if (currentIndent > indent) fail('unexpected indentation', index)
      if (line.trimStart().startsWith('- ')) break

      const entry = splitEntry(line.trimStart())
      if (!entry) fail(`expected "key: value", got ${JSON.stringify(line.trim())}`, index)
      index += 1
      result[entry.key] = parseValue(entry.rest, indent)
    }
    return result
  }

  function parseSequence(indent) {
    const result = []
    while (true) {
      skipBlank()
      if (index >= lines.length) break
      const line = lines[index]
      if (indentOf(line) !== indent || !line.trimStart().startsWith('-')) break

      const rest = line.trimStart().slice(1).trimStart()
      index += 1

      if (rest === '') {
        result.push(parseNode(indent + 2))
        continue
      }

      const entry = splitEntry(rest)
      if (entry) {
        // `- name: q` starts a mapping whose later keys sit at indent + 2.
        result.push(parseMapping(indent + 2, { [entry.key]: parseValue(entry.rest, indent + 2) }))
      } else {
        result.push(parseScalar(rest))
      }
    }
    return result
  }

  const document = parseNode(0)
  skipBlank()
  if (index < lines.length) fail('trailing content after the document', index)
  return document
}
