// X-152: the sheet island catches a render error and offers a way back.
//
// The boundary is the point of this wrapper, so `Sheet` is mocked: rendering
// the real one would test the sheet (Sheet.test.tsx does that) and would bury
// the one behaviour here under a canvas and a session fetch.

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Profile } from '../../lib/db/profile'

const state = vi.hoisted(() => ({ shouldThrow: true }))

vi.mock('./Sheet', () => ({
  Sheet: () => {
    if (state.shouldThrow) throw new Error('sheet exploded')
    return <p>sheet content</p>
  },
}))

import { SheetIsland } from './SheetIsland'

const FIXED = '2026-08-01T00:00:00.000Z'

const profile: Profile = {
  id: 'p1',
  handle: 'demo-dev',
  kind: 'USER',
  displayName: 'DEMO DEV',
  title: null,
  bio: null,
  seed: 7,
  joinedOn: '2021-03-01',
  comms: [],
  bannerConfig: null,
  bannerUrl: null,
  ogUrl: null,
  ownerId: null,
  mint: null,
  rev: 1,
  createdAt: FIXED,
  updatedAt: FIXED,
}

beforeEach(() => {
  state.shouldThrow = true
  // React prints the caught error; the boundary's own line is what we assert.
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('SheetIsland', () => {
  it('catches a sheet render error and recovers on retry', () => {
    render(<SheetIsland profile={profile} quests={[]} />)

    expect(screen.getByRole('alert').textContent).toContain('THE SHEET DID NOT RENDER')
    expect(screen.getByText('sheet exploded')).toBeTruthy()

    state.shouldThrow = false
    fireEvent.click(screen.getByRole('button', { name: /try again/i }))

    expect(screen.getByText('sheet content')).toBeTruthy()
  })

  it('always offers a reload as the second recovery action', () => {
    render(<SheetIsland profile={profile} quests={[]} />)
    expect(screen.getByRole('button', { name: /reload/i })).toBeTruthy()
  })
})
