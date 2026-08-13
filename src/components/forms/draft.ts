// Shape and cleanup for the identity half of a profile. Kept out of the
// component file so the form stays exports-only-components and fast refresh
// keeps working.

import type { Comm } from '../../lib/validation/profile'

export type IdentityDraft = {
  displayName: string
  title: string
  bio: string
  joinedOn: string
  comms: Comm[]
}

/**
 * Drops the blank rows the form deliberately allows: adding a comm creates it
 * with an empty handle so there is something to type into, and an abandoned
 * one should not reach the API as a validation error.
 */
export function commsForSave(comms: Comm[]): Comm[] {
  return comms
    .map((comm) => ({ ...comm, handle: comm.handle.trim() }))
    .filter((comm) => comm.handle.length > 0)
}

/** Trims the strings and turns the optional blanks into the nulls D1 stores. */
export function identityForSave(draft: IdentityDraft) {
  return {
    displayName: draft.displayName.trim(),
    title: draft.title.trim() || null,
    bio: draft.bio.trim() || null,
    joinedOn: draft.joinedOn,
    comms: commsForSave(draft.comms),
  }
}
