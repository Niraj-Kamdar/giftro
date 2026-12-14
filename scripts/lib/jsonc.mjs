// JSON-with-comments, the format wrangler.jsonc is written in.
//
// A tiny shared helper rather than a dependency: the only JSONC in the repo is
// wrangler.jsonc, and two scripts read it (inventory and the KV audit).

export function parseJsonc(text) {
  let out = ''
  let inString = false
  let i = 0

  while (i < text.length) {
    const char = text[i]
    if (inString) {
      out += char
      if (char === '\\') {
        out += text[i + 1] ?? ''
        i += 2
        continue
      }
      if (char === '"') inString = false
      i += 1
      continue
    }
    if (char === '"') {
      inString = true
      out += char
      i += 1
      continue
    }
    if (char === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i += 1
      continue
    }
    if (char === '/' && text[i + 1] === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1
      i += 2
      continue
    }
    out += char
    i += 1
  }

  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'))
}
