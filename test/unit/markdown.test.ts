// The safe markdown subset (F-018). The point of these tests is not layout --
// it is that no input can produce anything but text, a known inline type, or an
// http(s) link.

import { describe, expect, it } from 'vitest'
import { parseInline, parseMarkdown } from '../../src/lib/sheet/markdown'

describe('parseInline', () => {
  it('reads bold, italics, code and links', () => {
    expect(parseInline('a **b** *c* `d` [e](https://example.com)')).toEqual([
      { type: 'text', value: 'a ' },
      { type: 'strong', value: 'b' },
      { type: 'text', value: ' ' },
      { type: 'em', value: 'c' },
      { type: 'text', value: ' ' },
      { type: 'code', value: 'd' },
      { type: 'text', value: ' ' },
      { type: 'link', href: 'https://example.com', value: 'e' },
    ])
  })

  it('never turns a javascript: link into a link', () => {
    const spans = parseInline('[click](javascript:alert(1))')
    expect(spans.some((span) => span.type === 'link')).toBe(false)
    // The URL stays visible as text rather than silently disappearing.
    expect(spans.map((span) => ('value' in span ? span.value : '')).join('')).toBe(
      'click (javascript:alert(1))',
    )
  })

  it('refuses data: and relative links', () => {
    for (const url of ['data:text/html,x', '/media/x.png', 'example.com']) {
      const spans = parseInline(`[x](${url})`)
      expect(spans.some((span) => span.type === 'link')).toBe(false)
    }
  })

  it('treats HTML as characters, not markup', () => {
    expect(parseInline('<script>alert(1)</script>')).toEqual([
      { type: 'text', value: '<script>alert(1)</script>' },
    ])
  })

  it('leaves unmatched markers as literal text', () => {
    expect(parseInline('**not closed')).toEqual([{ type: 'text', value: '**not closed' }])
    expect(parseInline('`not closed')).toEqual([{ type: 'text', value: '`not closed' }])
  })
})

describe('parseMarkdown', () => {
  it('groups prose into paragraphs separated by blank lines', () => {
    expect(parseMarkdown('one\ntwo\n\nthree')).toEqual([
      {
        type: 'paragraph',
        spans: [{ type: 'text', value: 'one two' }],
      },
      { type: 'paragraph', spans: [{ type: 'text', value: 'three' }] },
    ])
  })

  it('groups a run of list items and switches kind on a change of marker', () => {
    const blocks = parseMarkdown('- a\n- b\n\n1. c\n2. d')
    expect(blocks).toEqual([
      {
        type: 'list',
        ordered: false,
        items: [[{ type: 'text', value: 'a' }], [{ type: 'text', value: 'b' }]],
      },
      {
        type: 'list',
        ordered: true,
        items: [[{ type: 'text', value: 'c' }], [{ type: 'text', value: 'd' }]],
      },
    ])
  })

  it('handles CRLF and returns nothing for empty input', () => {
    expect(parseMarkdown('')).toEqual([])
    expect(parseMarkdown('  \n ')).toEqual([])
    expect(parseMarkdown('a\r\nb')).toEqual([
      { type: 'paragraph', spans: [{ type: 'text', value: 'a b' }] },
    ])
  })

  it('bounds the work with a length cap', () => {
    const blocks = parseMarkdown('x'.repeat(20_000))
    expect(blocks).toHaveLength(1)
    const spans = blocks[0].type === 'paragraph' ? blocks[0].spans : []
    expect(spans[0]).toEqual({ type: 'text', value: 'x'.repeat(8_000) })
  })
})
