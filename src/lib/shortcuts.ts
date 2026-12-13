/**
 * The keyboard shortcuts Giftro actually implements, F-147.
 *
 * One registry, so the help modal cannot drift from reality: every entry here
 * names a handler that exists (the palette's ⌘K, this modal's `?`, the
 * editor's 1–5 tab switch, the share menu's `s`). Adding a shortcut means
 * adding it here too, and the test checks the ids are unique and the three
 * headline ones are present.
 */

export type Shortcut = {
  id: string
  /** Rendered as separate keycaps: ['⌘', 'K']. */
  keys: string[]
  /** The non-Mac spelling, when it differs. */
  alternative?: string
  label: string
  /** Where it works / what it does in one line. */
  context: string
}

export type ShortcutGroup = {
  id: 'global' | 'editor' | 'share'
  title: string
  shortcuts: Shortcut[]
}

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    id: 'global',
    title: 'EVERYWHERE',
    shortcuts: [
      {
        id: 'command-palette',
        keys: ['⌘', 'K'],
        alternative: 'Ctrl K',
        label: 'Command palette',
        context: 'Jump to a person, an org or a page',
      },
      {
        id: 'shortcuts-help',
        keys: ['?'],
        label: 'Keyboard shortcuts',
        context: 'This list',
      },
      {
        id: 'close-overlay',
        keys: ['Esc'],
        label: 'Close',
        context: 'Any open menu, modal or the palette',
      },
    ],
  },
  {
    id: 'editor',
    title: 'IN THE EDITOR',
    shortcuts: [
      {
        id: 'editor-tab',
        keys: ['1', '–', '5'],
        label: 'Switch tab',
        context: 'Identity, banner, appearance, quests, analytics',
      },
    ],
  },
  {
    id: 'share',
    title: 'SHARING',
    shortcuts: [
      {
        id: 'share',
        keys: ['S'],
        label: 'Open the share menu',
        context: 'On a Giftro sheet',
      },
    ],
  },
]

export function shortcutById(id: string): Shortcut | undefined {
  for (const group of SHORTCUT_GROUPS) {
    const found = group.shortcuts.find((shortcut) => shortcut.id === id)
    if (found) return found
  }
  return undefined
}

/** Structurally typed so a test can pass a plain object and a handler an element. */
export type EditableLike = { tagName?: string; isContentEditable?: boolean } | null | undefined

/**
 * Whether a keystroke belongs to whatever the person is typing into. Every
 * global shortcut checks this first, or `?` becomes impossible to type and
 * `s` opens the share menu mid-sentence.
 */
export function isEditableTarget(target: EditableLike): boolean {
  if (!target) return false
  if (target.isContentEditable) return true
  const tag = target.tagName?.toUpperCase()
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

/**
 * True while a modal dialog is open. Global shortcuts check this so a key
 * pressed while reading the palette or the shortcut list does not also act on
 * the page behind it. Guarded for the server, where there is no document.
 */
export function hasOpenModal(): boolean {
  if (typeof document === 'undefined') return false
  return document.querySelector('[role="dialog"][aria-modal="true"]') !== null
}
