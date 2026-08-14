// Both faces of the ID card, off-screen, into one PDF.

import { buildPdf, deflate, toRgb, type PdfPage } from './pdf'
import { CARD, CARD_PX, loadCardAssets, renderCard, type CardData, type CardFace } from './render'

const FACES: readonly CardFace[] = ['front', 'back']

async function page(card: CardData, face: CardFace): Promise<PdfPage> {
  const canvas = document.createElement('canvas')
  canvas.width = CARD_PX.width
  canvas.height = CARD_PX.height

  renderCard(canvas, card, face)

  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas is unavailable in this browser')

  const rgb = toRgb(ctx.getImageData(0, 0, canvas.width, canvas.height))
  return { data: await deflate(rgb), width: canvas.width, height: canvas.height }
}

export async function cardPdf(card: CardData): Promise<Blob> {
  await loadCardAssets()
  const pages = await Promise.all(FACES.map((face) => page(card, face)))
  return new Blob([buildPdf(pages, CARD)], { type: 'application/pdf' })
}

/** `niraj` → `niraj-giftro-id-card.pdf`, so a downloads folder stays legible. */
export function cardFilename(card: CardData): string {
  const stem = card.handle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `${stem || 'giftro'}-giftro-id-card.pdf`
}

export async function downloadCardPdf(card: CardData): Promise<void> {
  const blob = await cardPdf(card)
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = cardFilename(card)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}
