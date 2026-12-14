// The grid's rows come from an infinite datasource, and AG Grid's own overlay
// is the only place a failed block would show. These tests drive the datasource
// directly through a stub grid: a failure must surface as a visible alert and
// RETRY must ask the grid for the data again.

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Datasource = {
  getRows: (params: {
    startRow: number
    successCallback: (rows: unknown[], total: number) => void
    failCallback: () => void
  }) => Promise<void>
}

const mocks = vi.hoisted(() => ({ get: vi.fn(), setGridOption: vi.fn() }))
const captured = vi.hoisted(() => ({
  onGridReady: undefined as undefined | ((event: unknown) => void),
}))

vi.mock('../../lib/api/client', () => ({ api: { get: mocks.get } }))

vi.mock('ag-grid-react', () => ({
  AgGridReact: (props: { onGridReady?: (event: unknown) => void }) => {
    captured.onGridReady = props.onGridReady
    return <div data-testid="grid" />
  },
}))

vi.mock('ag-grid-community', () => ({
  ModuleRegistry: { registerModules: vi.fn() },
  InfiniteRowModelModule: {},
  PaginationModule: {},
  themeQuartz: { withParams: () => ({}) },
}))

import { ProfileGrid } from './ProfileGrid'

beforeEach(() => {
  mocks.get.mockReset()
  mocks.setGridOption.mockReset()
})

afterEach(cleanup)

const mountGrid = (): Datasource => {
  render(<ProfileGrid />)
  act(() => captured.onGridReady?.({ api: { setGridOption: mocks.setGridOption } }))
  return mocks.setGridOption.mock.calls[0][1] as Datasource
}

describe('ProfileGrid teardown', () => {
  it('drops a pending search debounce instead of firing it after unmount', () => {
    vi.useFakeTimers()
    render(<ProfileGrid />)
    act(() => captured.onGridReady?.({ api: { setGridOption: mocks.setGridOption } }))

    fireEvent.change(screen.getByPlaceholderText('Search handle, name, or social...'), {
      target: { value: 'nir' },
    })

    // Switching tabs inside the dashboard unmounts the grid; 300ms later the
    // timer would otherwise call `refetch` against a grid that is gone.
    cleanup()
    act(() => vi.advanceTimersByTime(500))

    // The one call is the initial datasource install, not the debounce.
    expect(mocks.setGridOption).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })
})

describe('ProfileGrid fetch failures', () => {
  it('shows the error and retries the datasource', async () => {
    mocks.get.mockResolvedValueOnce({
      ok: false,
      error: { status: 500, code: 'INTERNAL', message: 'Could not load profiles.', fields: {} },
    })

    const datasource = mountGrid()
    const failCallback = vi.fn()
    await act(async () => {
      await datasource.getRows({ startRow: 0, successCallback: vi.fn(), failCallback })
    })

    expect(failCallback).toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('Could not load profiles.')

    mocks.get.mockResolvedValueOnce({ ok: true, value: { profiles: [], total: 0 } })
    fireEvent.click(screen.getByRole('button', { name: 'RETRY' }))
    expect(mocks.setGridOption).toHaveBeenCalledTimes(2)

    const successCallback = vi.fn()
    await act(async () => {
      await datasource.getRows({ startRow: 0, successCallback, failCallback: vi.fn() })
    })

    expect(successCallback).toHaveBeenCalledWith([], 0)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
