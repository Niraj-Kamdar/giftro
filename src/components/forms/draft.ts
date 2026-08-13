// Shape and cleanup for the identity half of a profile. Kept out of the
// component file so the form stays exports-only-components and fast refresh
// keeps working.

import { COMM_PRESETS } from '../../lib/sheet/view'
import type { Comm } from '../../lib/validation/profile'

export type IdentityDraft = {
  displayName: string
  title: string
  bio: string
  joinedOn: string
  comms: Comm[]
}

/**
 * One editable row per preset, in preset order, carrying whatever handle the
 * profile already has.
 *
 * The form used to make you pick a network from a chip rail before it would
 * give you somewhere to type — a click per link, and no way to see what was on
 * offer without adding it. Every row is present from the start instead, and
 * filling one is optional; `commsForSave` throws the blanks away.
 *
 * Anything stored under a label we don't recognise is kept and appended, so an
 * older row never disappears just because the preset list moved on.
 */
export function commRows(stored: readonly Comm[]): Comm[] {
  const byLabel = new Map(stored.map((comm) => [comm.label.trim().toUpperCase(), comm]))

  const rows = COMM_PRESETS.map((preset) => ({
    label: preset.label,
    handle: byLabel.get(preset.label)?.handle ?? '',
    tone: preset.tone,
  }))

  const known = new Set(COMM_PRESETS.map((preset) => preset.label))
  const extras = stored.filter((comm) => !known.has(comm.label.trim().toUpperCase()))

  return [...rows, ...extras]
}

/**
 * Drops the blank rows the form deliberately allows: every preset gets a row
 * whether or not you fill it, and an untouched one should not reach the API.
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
