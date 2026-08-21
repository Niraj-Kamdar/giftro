// The share-card layout, as data — no DOM, no canvas, so it can run inside a
// Worker and be unit tested without satori. `src/lib/api/og.ts` is the only
// caller; it hands this element tree to satori and renders the SVG it returns.
//
// Follows the same shape as `cardFromProfile` in `card/render.ts`: derive from
// a `Profile` + `Quest[]` using the sheet's existing pure functions, reuse the
// card's colour and font constants so the share image matches the sheet's
// visual language rather than inventing a new one.

import type { Quest } from '../db/quest'
import type { Profile } from '../db/profile'
import { deriveProgression, avatarSeed, pinnedComms, profileUrl } from './view'
import { ART_GRID, glyphArt } from './art'

export const OG_WIDTH = 1200
export const OG_HEIGHT = 630

const INK = '#05050b'
const AQUA = '#00f5d4'
const SKY = '#00bbf9'
const LAVENDER = '#9b5de5'
const PINK = '#f15bb5'

const DISPLAY = 'Chakra Petch'
const DATA = 'JetBrains Mono'

/** A satori-compatible element — no JSX, so this is the plain-object form. */
export type OgElement = {
  type: string
  props: Record<string, unknown> & {
    children?: OgElement | (OgElement | null)[] | string | null
  }
}

const el = (
  type: string,
  props: Record<string, unknown> = {},
  children?: OgElement | (OgElement | null)[] | string | null,
): OgElement => ({ type, props: children !== undefined ? { ...props, children } : props })

/** Truncates on a word boundary so the card never cuts a word in half. */
function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  const cut = text.slice(0, maxChars)
  const lastSpace = cut.lastIndexOf(' ')
  return `${(lastSpace > maxChars * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`
}

const TONES = [AQUA, SKY, LAVENDER, PINK]

function backgroundShapes(seed: number): OgElement[] {
  const art = glyphArt(seed, 10)
  const scaleX = OG_WIDTH / ART_GRID
  const scaleY = OG_HEIGHT / ART_GRID

  // Satori's clip-path support does not cover polygons, so triangles render
  // as squares here — a decorative wash, not the portrait, so the substitution
  // is invisible at this scale. Dimmed well below the portrait's own opacity —
  // a wash that competes with the card's own text defeats the point of it.
  return art.shapes.map((shape) =>
    el('div', {
      style: {
        position: 'absolute',
        left: shape.x * scaleX - (shape.size * scaleX) / 2,
        top: shape.y * scaleY - (shape.size * scaleY) / 2,
        width: shape.size * scaleX,
        height: shape.size * scaleY,
        borderRadius: shape.kind === 'circle' ? '9999px' : '12px',
        background: shape.color,
        opacity: shape.opacity * 0.16,
      },
    }),
  )
}

/** Assembles the satori element tree for `handle`'s share image. */
export function ogCard(profile: Profile, quests: readonly Quest[]): OgElement {
  const progression = deriveProgression(quests)
  const comms = pinnedComms(profile.comms)
  const seed = avatarSeed(profile)

  return el(
    'div',
    {
      style: {
        width: OG_WIDTH,
        height: OG_HEIGHT,
        display: 'flex',
        flexDirection: 'column',
        position: 'relative',
        background: INK,
        fontFamily: DATA,
      },
    },
    [
      el('div', {
        style: { position: 'absolute', inset: 0, display: 'flex' },
      }, backgroundShapes(seed)),
      el(
        'div',
        {
          style: {
            position: 'relative',
            display: 'flex',
            flexDirection: 'column',
            width: '100%',
            height: '100%',
            padding: '64px 72px',
          },
        },
        [
          el(
            'div',
            {
              style: {
                display: 'flex',
                fontFamily: DISPLAY,
                fontWeight: 700,
                fontSize: 22,
                letterSpacing: 4,
                color: LAVENDER,
              },
            },
            'GIFTRO',
          ),
          el(
            'div',
            {
              style: {
                display: 'flex',
                flexDirection: 'column',
                flex: 1,
                justifyContent: 'center',
                gap: 16,
              },
            },
            [
              el(
                'div',
                {
                  style: {
                    display: 'flex',
                    fontFamily: DISPLAY,
                    fontWeight: 700,
                    fontSize: 68,
                    color: '#ffffff',
                    lineHeight: 1.05,
                  },
                },
                truncate(profile.displayName, 32),
              ),
              profile.title
                ? el(
                    'div',
                    {
                      style: {
                        display: 'flex',
                        fontSize: 26,
                        letterSpacing: 2,
                        color: AQUA,
                      },
                    },
                    truncate(profile.title.toUpperCase(), 48),
                  )
                : null,
              profile.bio
                ? el(
                    'div',
                    {
                      style: {
                        display: 'flex',
                        fontSize: 24,
                        color: 'rgba(255,255,255,0.6)',
                        maxWidth: 880,
                      },
                    },
                    truncate(profile.bio, 140),
                  )
                : null,
            ],
          ),
          el(
            'div',
            {
              style: {
                display: 'flex',
                alignItems: 'flex-end',
                justifyContent: 'space-between',
              },
            },
            [
              el(
                'div',
                { style: { display: 'flex', gap: 24, alignItems: 'center' } },
                [
                  el(
                    'div',
                    {
                      style: {
                        display: 'flex',
                        fontFamily: DISPLAY,
                        fontWeight: 700,
                        fontSize: 22,
                        color: AQUA,
                      },
                    },
                    `LV ${progression.level}`,
                  ),
                  el(
                    'div',
                    { style: { display: 'flex', fontSize: 18, color: 'rgba(255,255,255,0.5)' } },
                    `${progression.totalXp} AURA`,
                  ),
                  ...(comms.length > 0
                    ? [
                        el(
                          'div',
                          { style: { display: 'flex', gap: 16 } },
                          comms.map((comm, index) =>
                            el(
                              'div',
                              {
                                style: {
                                  display: 'flex',
                                  fontSize: 16,
                                  color: TONES[index % TONES.length],
                                },
                              },
                              truncate(comm.handle.trim(), 24),
                            ),
                          ),
                        ),
                      ]
                    : []),
                ],
              ),
              el(
                'div',
                {
                  style: {
                    display: 'flex',
                    fontFamily: DISPLAY,
                    fontWeight: 700,
                    fontSize: 22,
                    color: '#ffffff',
                  },
                },
                profileUrl(profile.handle),
              ),
            ],
          ),
        ],
      ),
    ],
  )
}
