// The share-card layout, as data — no DOM, no canvas, so it can run inside a
// Worker and be unit tested without satori. `src/lib/api/og.ts` is the only
// caller; it hands this element tree to satori and renders the SVG it returns.
//
// Follows the same shape as `cardFromProfile` in `card/render.ts`: derive from
// a `Profile` + `Quest[]` using the sheet's existing pure functions, reuse the
// card's colour and font constants so the share image matches the sheet's
// visual language rather than inventing a new one.

import type { BadgeOnSheet } from '../db/badge'
import type { Quest } from '../db/quest'
import type { Profile } from '../db/profile'
import { type BadgeKind } from '../validation/badge'
import { deriveProgression, avatarSeed, pinnedComms, profileUrl } from './view'
import { ART_GRID, glyphArt } from './art'

export const OG_WIDTH = 1200
export const OG_HEIGHT = 630

const INK = '#05050b'
const AQUA = '#00f5d4'
const SKY = '#00bbf9'
const LAVENDER = '#9b5de5'
const PINK = '#f15bb5'
const BANANA = '#fee440'

/** Same kind→colour language as the sheet's badge wall. */
const BADGE_TONE: Record<BadgeKind, string> = {
  AWARD: BANANA,
  MEMBERSHIP: SKY,
  ATTENDANCE: AQUA,
}

/**
 * A card is a share image, not the sheet: it gets a summary, never the wall.
 * Three kinds is the whole taxonomy today, so the cap is about a future kind
 * not turning the strip into a second paragraph -- and it makes the element
 * count a constant no matter how many badges a profile holds.
 */
export const OG_MAX_BADGE_KINDS = 3

export type BadgeSummary = {
  total: number
  kinds: { kind: BadgeKind; count: number }[]
}

/**
 * Counts by kind, ordered by what a kind is worth (award, membership,
 * attendance) so the most meaningful claim is the one that survives the cap.
 * Pure and bounded: this is the whole of what the OG card may say about badges.
 */
export function summarizeBadges(badges: readonly { kind: BadgeKind }[]): BadgeSummary {
  const counts = new Map<BadgeKind, number>()
  for (const badge of badges) counts.set(badge.kind, (counts.get(badge.kind) ?? 0) + 1)

  const order: readonly BadgeKind[] = ['AWARD', 'MEMBERSHIP', 'ATTENDANCE']
  return {
    total: badges.length,
    kinds: order
      .filter((kind) => counts.has(kind))
      .slice(0, OG_MAX_BADGE_KINDS)
      .map((kind) => ({ kind, count: counts.get(kind)! })),
  }
}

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

/**
 * The badge strip, or null when there is nothing to show. Every child is
 * fixed: one label plus at most three chips of two elements each, so a profile
 * with a hundred badges costs exactly what one with one costs.
 */
function badgeStrip(badges: readonly BadgeOnSheet[]): OgElement | null {
  const summary = summarizeBadges(badges)
  if (summary.total === 0) return null

  return el(
    'div',
    {
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: 18,
        marginBottom: 22,
        fontSize: 16,
        color: 'rgba(255,255,255,0.45)',
      },
    },
    [
      el(
        'div',
        { style: { display: 'flex' } },
        `${summary.total} BADGE${summary.total === 1 ? '' : 'S'}`,
      ),
      ...summary.kinds.map(({ kind, count }) =>
        el(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              gap: 7,
              fontSize: 16,
              color: BADGE_TONE[kind],
            },
          },
          [
            el('div', {
              style: {
                width: 9,
                height: 9,
                borderRadius: 2,
                background: BADGE_TONE[kind],
              },
            }),
            el('div', { style: { display: 'flex' } }, `${count} ${kind}`),
          ],
        ),
      ),
    ],
  )
}

/** Assembles the satori element tree for `handle`'s share image. */
export function ogCard(
  profile: Profile,
  quests: readonly Quest[],
  badges: readonly BadgeOnSheet[] = [],
): OgElement {
  const progression = deriveProgression(quests)
  const comms = pinnedComms(profile.comms)
  const seed = avatarSeed(profile)
  const badgeLine = badgeStrip(badges)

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
          badgeLine,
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
