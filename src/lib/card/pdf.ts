// A two-page PDF holding one image per page. That is the entire feature, which
// is why there is no PDF library in package.json — jsPDF is ~350KB to place two
// rectangles, and this file is the part of it we would use.
//
// The pages are images rather than PDF text because the card is already drawn:
// the same canvas routine paints the on-screen preview and the printable file,
// so what you download cannot drift from what you approved. The cost is that
// the text in the PDF is not selectable, which nobody does to a business card.
//
// Compression is Flate over raw RGB rather than JPEG. A JPEG page would be a
// tenth the size, but this is print-resolution artwork whose whole job on the
// back is to be scanned, and DCT ringing around QR modules is exactly the
// artefact a cheap reader fails on.

/** Compressed image data plus the pixel dimensions its stream decodes to. */
export type PdfPage = {
  /**
   * zlib-compressed 8-bit RGB samples, row-major, top row first.
   *
   * Spelled with its buffer type because a `Uint8Array<ArrayBufferLike>` may be
   * backed by a SharedArrayBuffer, which `Blob` will not take.
   */
  data: Uint8Array<ArrayBuffer>
  width: number
  height: number
}

/** Page box in PostScript points (72 to the inch). */
export type PdfSize = { width: number; height: number }

const ascii = (text: string): Uint8Array => {
  const out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff
  return out
}

/**
 * Objects are numbered 1 catalog, 2 page tree, then three per page: the page,
 * its content stream and its image. The xref table wants the byte offset of
 * every one of them, so the whole file is assembled as a list of chunks with a
 * running offset rather than concatenated at the end.
 */
export function buildPdf(pages: readonly PdfPage[], size: PdfSize): Uint8Array<ArrayBuffer> {
  const chunks: Uint8Array[] = []
  const offsets: number[] = []
  let offset = 0

  const push = (bytes: Uint8Array) => {
    chunks.push(bytes)
    offset += bytes.length
  }
  const write = (text: string) => push(ascii(text))
  const startObject = (id: number) => {
    offsets[id] = offset
    write(`${id} 0 obj\n`)
  }

  write('%PDF-1.4\n')
  // Four bytes above 127, which is how a reader tells the file is binary and a
  // transfer that would mangle it knows not to treat it as text.
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))

  const pageId = (index: number) => 3 + index * 3
  const kids = pages.map((_, index) => `${pageId(index)} 0 R`).join(' ')

  startObject(1)
  write('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')

  startObject(2)
  write(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>\nendobj\n`)

  pages.forEach((page, index) => {
    const id = pageId(index)
    const contentId = id + 1
    const imageId = id + 2

    // Scale the unit square the image occupies up to the page box. PDF image
    // space runs top row first, so this places it the right way up.
    const content = `q ${size.width} 0 0 ${size.height} 0 0 cm /Im0 Do Q\n`

    startObject(id)
    write(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size.width} ${size.height}]` +
        ` /Resources << /XObject << /Im0 ${imageId} 0 R >> >>` +
        ` /Contents ${contentId} 0 R >>\nendobj\n`,
    )

    startObject(contentId)
    write(`<< /Length ${content.length} >>\nstream\n${content}endstream\nendobj\n`)

    startObject(imageId)
    write(
      `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height}` +
        ` /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode` +
        ` /Length ${page.data.length} >>\nstream\n`,
    )
    push(page.data)
    write('\nendstream\nendobj\n')
  })

  const total = 2 + pages.length * 3
  const xref = offset

  // Every entry is exactly 20 bytes — a reader seeks into this table by
  // multiplying, so the trailing space before the newline is load-bearing.
  write(`xref\n0 ${total + 1}\n`)
  write('0000000000 65535 f \n')
  for (let id = 1; id <= total; id += 1) {
    write(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`)
  }

  write(`trailer\n<< /Size ${total + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)

  const file = new Uint8Array(offset)
  let at = 0
  for (const chunk of chunks) {
    file.set(chunk, at)
    at += chunk.length
  }
  return file
}

/** RGBA from a canvas down to the RGB the PDF image dictionary declares. */
export function toRgb(image: ImageData): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array((image.data.length / 4) * 3)
  for (let source = 0, target = 0; source < image.data.length; source += 4, target += 3) {
    out[target] = image.data[source]
    out[target + 1] = image.data[source + 1]
    out[target + 2] = image.data[source + 2]
  }
  return out
}

/** zlib, not raw deflate — `/FlateDecode` expects the two-byte header. */
export async function deflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}
