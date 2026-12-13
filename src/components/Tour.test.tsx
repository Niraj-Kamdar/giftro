import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EDITOR_TOUR_STEPS, EDITOR_TOUR_STORAGE_KEY } from '../lib/tour'
import { Tour } from './Tour'

describe('Tour', () => {
  beforeEach(() => localStorage.clear())
  afterEach(cleanup)

  it('walks the steps and stays gone once finished', () => {
    const { unmount } = render(<Tour />)
    expect(screen.getByText(EDITOR_TOUR_STEPS[0].title)).toBeTruthy()

    for (let index = 1; index < EDITOR_TOUR_STEPS.length; index += 1) {
      fireEvent.click(screen.getByRole('button', { name: /next/i }))
      expect(screen.getByText(EDITOR_TOUR_STEPS[index].title)).toBeTruthy()
    }

    fireEvent.click(screen.getByRole('button', { name: /got it/i }))
    expect(screen.queryByText(EDITOR_TOUR_STEPS.at(-1)!.title)).toBeNull()
    expect(localStorage.getItem(EDITOR_TOUR_STORAGE_KEY)).toBe('seen')

    unmount()
    render(<Tour />)
    expect(screen.queryByText(EDITOR_TOUR_STEPS[0].title)).toBeNull()
  })

  it('dismisses on skip, and remembers it', () => {
    render(<Tour />)
    fireEvent.click(screen.getByRole('button', { name: 'SKIP' }))
    expect(screen.queryByText(EDITOR_TOUR_STEPS[0].title)).toBeNull()
    expect(localStorage.getItem(EDITOR_TOUR_STORAGE_KEY)).toBe('seen')
  })

  it('reports the current step so the editor can highlight the tab', () => {
    const seen: (string | undefined)[] = []
    render(<Tour onStep={(step) => seen.push(step?.tab)} />)
    fireEvent.click(screen.getByRole('button', { name: /next/i }))
    expect(seen).toContain('identity')
    expect(seen).toContain('banner')
  })
})
