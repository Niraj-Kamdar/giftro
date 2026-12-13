// The ID card: a preview of both faces, and the PDF they print from.
//
// Two entry points because the card is wanted in two places with different room
// for it — the editor shows the faces while you type, the sheet just offers the
// file.

import { useEffect, useRef, useState } from 'react'
import { downloadCardPdf } from '../../lib/card/export'
import { CARD_PX, loadCardAssets, renderCard, type CardData, type CardFace } from '../../lib/card/render'
import { Download, IdCard, Loader2 } from '../icons'
import { GhostButton, Panel, PanelHead, type AccentName } from './ui'

/** Shared by both entry points: one in-flight export, one error line. */
function useCardDownload(card: CardData) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const download = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await downloadCardPdf(card)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Export failed')
    } finally {
      setBusy(false)
    }
  }

  return { busy, error, download }
}

export function CardDownloadButton({
  card,
  accent = 'banana',
  className = '',
}: {
  card: CardData
  accent?: AccentName
  className?: string
}) {
  const { busy, download } = useCardDownload(card)

  return (
    <GhostButton accent={accent} className={className} onClick={() => void download()}>
      {busy ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <IdCard className="h-3.5 w-3.5" />
      )}
      ID CARD
    </GhostButton>
  )
}

export function CardPreview({ card }: { card: CardData }) {
  const [face, setFace] = useState<CardFace>('front')
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const { busy, error, download } = useCardDownload(card)

  useEffect(() => {
    let live = true
    const canvas = canvasRef.current
    if (!canvas) return

    // Drawn once immediately so the panel is never blank, and again once the
    // fonts and the logo have loaded — a canvas does not reflow when either
    // one arrives.
    renderCard(canvas, card, face)
    void loadCardAssets().then(() => {
      if (live && canvasRef.current) renderCard(canvasRef.current, card, face)
    })

    return () => {
      live = false
    }
  }, [card, face])

  return (
    <Panel accent="banana" bodyClass="flex h-full flex-col">
      <PanelHead
        icon={<IdCard className="h-3.5 w-3.5" />}
        title="ID CARD"
        meta="3.5×2in · PDF"
        accent="banana"
      />

      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="cut-sm well p-2">
          <canvas
            ref={canvasRef}
            width={CARD_PX.width}
            height={CARD_PX.height}
            className="w-full"
            style={{ aspectRatio: `${CARD_PX.width}/${CARD_PX.height}` }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1">
            {(['front', 'back'] as const).map((side) => (
              <button
                key={side}
                type="button"
                onClick={() => setFace(side)}
                className={`cut-sm border px-2.5 py-1.5 font-display text-[10px] tracking-[0.18em] transition ${
                  face === side
                    ? 'border-banana-500/45 bg-banana-500/12 text-banana-500'
                    : 'border-white/10 bg-black/30 text-white/55 hover:text-white/75'
                }`}
              >
                {side.toUpperCase()}
              </button>
            ))}
          </div>

          <span className="flex-1" />

          <GhostButton accent="banana" onClick={() => void download()}>
            {busy ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Download className="h-3 w-3" />
            )}
            {busy ? 'BUILDING' : 'DOWNLOAD PDF'}
          </GhostButton>
        </div>

        {error && <p className="font-data text-[10px] text-pink-500">{error}</p>}

        <p className="font-data text-[10px] leading-relaxed text-white/55">
          Two pages at print resolution — you on the front, the scan code on the
          back. Print it double-sided and it is an ID card that opens your sheet.
          Pin up to six comms above to choose what it carries.
        </p>
      </div>
    </Panel>
  )
}
