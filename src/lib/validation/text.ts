/**
 * What a user typed, reduced to what a sheet can actually render.
 *
 * Pure and dependency-free so both ends run the same rule: the browser cleans
 * as you type, `FieldReader` cleans again on the way into D1. The client pass
 * is a courtesy — it keeps the counter honest and stops a paste from looking
 * fine and saving differently — and the server pass is the one that counts,
 * because the API is open to anything that can send JSON.
 *
 * The characters below are not typos anyone makes. They are what turns up when
 * a field is pasted in from a chat client, or filled deliberately: invisible
 * padding that inflates the length past a cap that is counting codepoints, and
 * bidi overrides that let a handle render as something other than what it
 * stores. Neither survives to the card, whose canvas draws what it is handed.
 */

/* eslint-disable no-control-regex */

/** C0 and C1 controls, minus the whitespace `WHITESPACE` already folds. */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g

/**
 * Zero-width and directional formatting characters, plus the soft hyphen. The
 * joiners are in here too: they are load-bearing in emoji sequences, which no
 * field on a sheet is for, and they are the usual way a cap gets padded out.
 */
const INVISIBLE =
  /[\u00AD\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/g

/** Every run of whitespace, the exotic spaces included, becomes one space. */
const WHITESPACE = /\s+/g

function strip(value: string): string {
  return value.normalize('NFC').replace(CONTROL, '').replace(INVISIBLE, '').replace(WHITESPACE, ' ')
}

/**
 * Trimmed, single-spaced, and free of anything that does not draw.
 *
 * Newlines fold in with the rest of the whitespace, because every field this
 * guards is one run of text on the sheet — a bio typed with hard breaks is
 * already rendered as one wrapped paragraph by both the panel and the card.
 */
export function cleanText(value: string): string {
  return strip(value).trim()
}

/**
 * The same clean, but safe to run on every keystroke.
 *
 * Trimming mid-edit fights the typist — the space between two words would
 * vanish the moment it was typed — so a trailing space survives here, and
 * `cleanText` takes it off at the boundary.
 */
export function cleanInput(value: string): string {
  return strip(value).replace(/^ /, '')
}
