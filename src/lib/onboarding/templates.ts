/**
 * Starter templates by persona.
 *
 * Data, not four bespoke forms: every template fills the same two identity
 * fields and seeds the same first-quest shape, so adding a persona is a row
 * here and nothing else. The handles are deliberately not prefilled — we do
 * not know them, and inventing `your-github` only deepens the edit somebody
 * has to do. `suggestedComms` names the rows worth filling instead.
 *
 * The first quest is created right after the profile, through the normal quest
 * API, so it is an ordinary quest from the moment it exists: editable,
 * deletable, and counted for XP like any other.
 */

import type { QuestCreate } from '../validation/quest'

export const PERSONAS = ['developer', 'creator', 'founder', 'community'] as const
export type PersonaId = (typeof PERSONAS)[number]

export type StarterTemplate = {
  id: PersonaId
  label: string
  blurb: string
  identity: {
    title: string
    bio: string
  }
  /** Labels to point at. Every comm row is already on screen; this is copy. */
  suggestedComms: readonly string[]
  firstQuest: QuestCreate
}

export const STARTER_TEMPLATES: readonly StarterTemplate[] = [
  {
    id: 'developer',
    label: 'DEVELOPER',
    blurb: 'Ships code and wants it findable.',
    identity: {
      title: 'SOFTWARE ENGINEER',
      bio: 'Builds things, writes them down, and is usually in a terminal.',
    },
    suggestedComms: ['GITHUB', 'X'],
    firstQuest: {
      type: 'PROJECT',
      status: 'IN_PROGRESS',
      title: 'Ship the next thing',
      blurb: 'The work in flight. Rename it once it is real.',
      stack: ['TYPESCRIPT', 'ASTRO'],
    },
  },
  {
    id: 'creator',
    label: 'CREATOR',
    blurb: 'Writes, records, publishes.',
    identity: {
      title: 'CREATOR',
      bio: 'Makes things people come back to: words, video, or both.',
    },
    suggestedComms: ['X', 'YOUTUBE'],
    firstQuest: {
      type: 'CONTENT',
      status: 'IN_PROGRESS',
      title: 'Publish the first piece',
      blurb: 'One thing out is worth ten things planned.',
      stack: ['WRITING'],
    },
  },
  {
    id: 'founder',
    label: 'FOUNDER',
    blurb: 'Building a product and a team.',
    identity: {
      title: 'FOUNDER',
      bio: 'Building a product, a team, and the thing that connects them.',
    },
    suggestedComms: ['X', 'LINKEDIN', 'SITE'],
    firstQuest: {
      type: 'PROJECT',
      status: 'IN_PROGRESS',
      title: 'Launch the product',
      blurb: 'What is it, who is it for, and where can people try it.',
      stack: ['PRODUCT'],
    },
  },
  {
    id: 'community',
    label: 'COMMUNITY',
    blurb: 'Runs the room and the people in it.',
    identity: {
      title: 'COMMUNITY LEAD',
      bio: 'Runs the room: events, members, and the people who show up.',
    },
    suggestedComms: ['TELEGRAM', 'X'],
    firstQuest: {
      type: 'PROJECT',
      status: 'IN_PROGRESS',
      title: 'Host the first meetup',
      blurb: 'A date, a room, and the people you want in it.',
      stack: ['EVENTS'],
    },
  },
]

export function templateById(id: PersonaId | null): StarterTemplate | undefined {
  return id === null ? undefined : STARTER_TEMPLATES.find((template) => template.id === id)
}
