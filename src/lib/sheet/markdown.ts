/**
 * A deliberately small markdown subset: paragraphs, ordered and unordered
 * lists, and inline `**strong**`, `*em*`, `` `code` `` and `[links](https://…)`.
 *
 * Why not a library: this renders text other people wrote on a page other
 * people visit, and the smallest safe thing is a parser that can only produce
 * React text nodes and `<a href>` with an http(s) URL. Raw HTML is never
 * recognised -- a `<script>` tag is just characters -- so there is no
 * sanitizer to get wrong and no `dangerouslySetInnerHTML` anywhere.
 *
 * Pure: no React, no DOM. `components/sheet/markdown.tsx` turns the tree into
 * elements, and this file is what the tests can exercise on its own.
 */

import { isHttpUrl } from '../validation/url'

/** A whole body is 4k by the quest validator; the margin is for headings etc. */
export const MAX_MARKDOWN = 8_000

export type MarkdownSpan =
  | { type: 'text'; value: string }
  | { type: 'strong'; value: string }
  | { type: 'em'; value: string }
  | { type: 'code'; value: string }
  | { type: 'link'; href: string; value: string }

export type MarkdownBlock =
  | { type: 'paragraph'; spans: MarkdownSpan[] }
  | { type: 'list'; ordered: boolean; items: MarkdownSpan[][] }

/**
 * Scans one line of text.
 *
 * Every construct is only consumed when both delimiters are present and
 * non-empty; otherwise the marker falls through as literal text. A link whose
 * URL is not http(s) degrades to its label plus the URL in parentheses, which
 * is visible rather than silently dropped -- and never becomes an href.
 */
export function parseInline(input: string): MarkdownSpan[] {
  const spans: MarkdownSpan[] = []
  let text = ''

  const flush = () => {
    if (text.length > 0) {
      spans.push({ type: 'text', value: text })
      text = ''
    }
  }

  let i = 0
  while (i < input.length) {
    const rest = input.slice(i)

    if (rest.startsWith('`')) {
      const end = input.indexOf('`', i + 1)
      if (end > i + 1) {
        flush()
        spans.push({ type: 'code', value: input.slice(i + 1, end) })
        i = end + 1
        continue
      }
    }

    if (rest.startsWith('**')) {
      const end = input.indexOf('**', i + 2)
      if (end > i + 2) {
        flush()
        spans.push({ type: 'strong', value: input.slice(i + 2, end) })
        i = end + 2
        continue
      }
    }

    if (rest.startsWith('*') || rest.startsWith('_')) {
      const marker = rest[0]
      const end = input.indexOf(marker, i + 1)
      if (end > i + 1) {
        flush()
        spans.push({ type: 'em', value: input.slice(i + 1, end) })
        i = end + 1
        continue
      }
    }

    if (rest.startsWith('[')) {
      const close = input.indexOf(']', i + 1)
      const open = close >= 0 ? input.indexOf('(', close + 1) : -1
      const end = open >= 0 ? input.indexOf(')', open + 1) : -1
      if (close > i + 1 && open === close + 1 && end > open + 1) {
        const label = input.slice(i + 1, close)
        const url = input.slice(open + 1, end)
        flush()
        if (isHttpUrl(url)) spans.push({ type: 'link', href: url, value: label })
        else spans.push({ type: 'text', value: `${label} (${url})` })
        i = end + 1
        continue
      }
    }

    text += input[i]
    i += 1
  }

  flush()
  return spans
}

const LIST_ITEM = /^([-*+]|\d+[.)])\s+(.*)$/

/** Block structure: blank lines separate, list runs group, everything else is prose. */
export function parseMarkdown(source: string): MarkdownBlock[] {
  const text = (source ?? '')
    .slice(0, MAX_MARKDOWN)
    .replace(/\r\n?/g, '\n')

  const blocks: MarkdownBlock[] = []
  let paragraph: string[] = []
  let list: { ordered: boolean; items: string[] } | null = null

  const flushParagraph = () => {
    if (paragraph.length === 0) return
    const spans = parseInline(paragraph.join(' '))
    if (spans.length > 0) blocks.push({ type: 'paragraph', spans })
    paragraph = []
  }

  const flushList = () => {
    if (!list) return
    const items = list.items.map(parseInline)
    if (items.length > 0) blocks.push({ type: 'list', ordered: list.ordered, items })
    list = null
  }

  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed.length === 0) {
      flushParagraph()
      flushList()
      continue
    }

    const item = LIST_ITEM.exec(trimmed)
    if (item) {
      flushParagraph()
      const ordered = /^\d/.test(item[1])
      if (!list || list.ordered !== ordered) {
        flushList()
        list = { ordered, items: [] }
      }
      list.items.push(item[2])
      continue
    }

    flushList()
    paragraph.push(trimmed)
  }

  flushParagraph()
  flushList()
  return blocks
}
