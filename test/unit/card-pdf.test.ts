// The PDF is hand-assembled, and the part a reader is least forgiving about is
// the cross-reference table: every entry is a byte offset, so an extra newline
// anywhere above it breaks a file that still looks fine in a text editor. These
// tests read the file back the way a reader does.

import { describe, expect, it } from 'vitest'
import { buildPdf, toRgb, type PdfPage } from '../../src/lib/card/pdf'

const CARD = { width: 252, height: 144 }

const page = (byte: number): PdfPage => ({
  data: new Uint8Array([byte, byte + 1, byte + 2]),
  width: 1050,
  height: 600,
})

/** Latin-1, which is what the structure is written in. */
const text = (bytes: Uint8Array): string => {
  let out = ''
  for (const byte of bytes) out += String.fromCharCode(byte)
  return out
}

describe('buildPdf', () => {
  const pdf = buildPdf([page(1), page(9)], CARD)
  const source = text(pdf)

  it('is a PDF with a binary marker', () => {
    expect(source.startsWith('%PDF-1.4\n')).toBe(true)
    // Four bytes above 127 on the second line, or a transfer may treat the
    // file as text and mangle the image streams.
    expect(pdf[9]).toBe('%'.charCodeAt(0))
    expect(pdf.slice(10, 14).every((byte) => byte > 127)).toBe(true)
    expect(source.endsWith('%%EOF\n')).toBe(true)
  })

  it('declares one page per face, in order', () => {
    expect(source).toContain('/Type /Pages /Kids [3 0 R 6 0 R] /Count 2')
    expect(source).toContain(`/MediaBox [0 0 ${CARD.width} ${CARD.height}]`)
  })

  it('points every xref entry at the object it numbers', () => {
    const startxref = Number(/startxref\n(\d+)\n/.exec(source)?.[1])
    expect(Number.isInteger(startxref)).toBe(true)
    expect(source.slice(startxref, startxref + 4)).toBe('xref')

    const header = /xref\n0 (\d+)\n/.exec(source.slice(startxref))
    const size = Number(header?.[1])
    // 1 catalog + 1 page tree + 3 objects per page, plus the free entry.
    expect(size).toBe(2 + 2 * 3 + 1)

    const table = startxref + (header?.[0].length ?? 0)
    for (let id = 1; id < size; id += 1) {
      // Entries are fixed-width and object 0 takes the first one, which is why
      // a reader can seek to an object by multiplying its number by 20.
      const entry = source.slice(table + id * 20, table + (id + 1) * 20)
      expect(entry).toMatch(/^\d{10} 00000 n \n$/)

      const offset = Number(entry.slice(0, 10))
      expect(source.slice(offset, offset + `${id} 0 obj`.length)).toBe(`${id} 0 obj`)
    }

    expect(source).toContain(`/Size ${size} /Root 1 0 R`)
  })

  it('writes each image stream at the length its dictionary claims', () => {
    for (const [id, byte] of [
      [5, 1],
      [8, 9],
    ]) {
      const start = source.indexOf(`${id} 0 obj`)
      expect(start).toBeGreaterThan(0)
      expect(source.slice(start)).toMatch(/^\d+ 0 obj\n<< \/Type \/XObject \/Subtype \/Image/)

      const length = Number(/\/Length (\d+) >>\nstream\n/.exec(source.slice(start))?.[1])
      expect(length).toBe(3)

      const streamAt = source.indexOf('stream\n', start) + 'stream\n'.length
      expect([...pdf.slice(streamAt, streamAt + length)]).toEqual([byte, byte + 1, byte + 2])
    }
  })
})

describe('toRgb', () => {
  it('drops the alpha channel the image dictionary does not declare', () => {
    const image = {
      data: new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 128]),
      width: 2,
      height: 1,
      colorSpace: 'srgb' as const,
    }

    expect([...toRgb(image as ImageData)]).toEqual([1, 2, 3, 4, 5, 6])
  })
})
