/**
 * F-147: the shortcut registry is the single source the help modal renders,
 * so what is pinned here is that it is coherent and that it names the
 * shortcuts the handlers actually implement.
 */

import { describe, expect, it } from 'vitest'
import {
  SHORTCUT_GROUPS,
  hasOpenModal,
  isEditableTarget,
  shortcutById,
} from '../../src/lib/shortcuts'

describe('shortcut registry', () => {
  it('has unique group and shortcut ids', () => {
    const groupIds = SHORTCUT_GROUPS.map((group) => group.id)
    expect(new Set(groupIds).size).toBe(groupIds.length)

    const all = SHORTCUT_GROUPS.flatMap((group) => group.shortcuts.map((s) => s.id))
    expect(new Set(all).size).toBe(all.length)
  })

  it('lists the shortcuts that exist: palette, editor tabs, share', () => {
    expect(shortcutById('command-palette')?.keys).toEqual(['⌘', 'K'])
    expect(shortcutById('command-palette')?.alternative).toBe('Ctrl K')
    expect(shortcutById('editor-tab')?.keys).toContain('1')
    expect(shortcutById('share')?.keys).toEqual(['S'])
  })

  it('gives every entry keys and human copy', () => {
    for (const group of SHORTCUT_GROUPS) {
      expect(group.title.length).toBeGreaterThan(0)
      for (const shortcut of group.shortcuts) {
        expect(shortcut.keys.length, shortcut.id).toBeGreaterThan(0)
        expect(shortcut.keys.every((key) => key.length > 0), shortcut.id).toBe(true)
        expect(shortcut.label.length, shortcut.id).toBeGreaterThan(0)
        expect(shortcut.context.length, shortcut.id).toBeGreaterThan(0)
      }
    }
  })

  it('returns undefined for an id nobody registered', () => {
    expect(shortcutById('not-a-shortcut')).toBeUndefined()
  })
})

describe('isEditableTarget', () => {
  it('is true for the fields a keystroke would be typed into', () => {
    expect(isEditableTarget({ tagName: 'INPUT' })).toBe(true)
    expect(isEditableTarget({ tagName: 'textarea' })).toBe(true)
    expect(isEditableTarget({ tagName: 'SELECT' })).toBe(true)
    expect(isEditableTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true)
  })

  it('is false for buttons, links and nothing at all', () => {
    expect(isEditableTarget({ tagName: 'BUTTON' })).toBe(false)
    expect(isEditableTarget({ tagName: 'A' })).toBe(false)
    expect(isEditableTarget(null)).toBe(false)
    expect(isEditableTarget(undefined)).toBe(false)
  })
})

describe('hasOpenModal', () => {
  it('is false on the server, where there is no document', () => {
    expect(hasOpenModal()).toBe(false)
  })
})
