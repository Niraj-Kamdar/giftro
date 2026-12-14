// The full profile table — every signup, searchable and paginated server-side.
//
// AG Grid's Infinite Row Model rather than the Server-Side Row Model: SSRM is
// an Enterprise feature needing a license key, and a flat search+paginate
// table needs nothing SSRM offers over `getRows({ startRow, endRow })`.
// `successCallback(rows, total)` is what puts the exact row count in the
// grid's own pager, so no separate count display is needed.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AgGridReact } from 'ag-grid-react'
import {
  InfiniteRowModelModule,
  ModuleRegistry,
  PaginationModule,
  themeQuartz,
  type ColDef,
  type GridApi,
  type GridReadyEvent,
  type IDatasource,
} from 'ag-grid-community'
import { AlertTriangle, BadgeCheck, Search } from '../icons'
import { api } from '../../lib/api/client'
import type { Profile } from '../../lib/db/profile'
import type { ProfileKind } from '../../lib/validation/profile'

ModuleRegistry.registerModules([InfiniteRowModelModule, PaginationModule])

const PAGE_SIZE = 50

const theme = themeQuartz.withParams({
  backgroundColor: '#04040a',
  foregroundColor: 'rgba(255,255,255,0.82)',
  headerBackgroundColor: 'rgba(255,255,255,0.03)',
  headerTextColor: 'rgba(255,255,255,0.5)',
  oddRowBackgroundColor: 'rgba(255,255,255,0.015)',
  rowHoverColor: 'rgba(255,255,255,0.05)',
  borderColor: 'rgba(255,255,255,0.1)',
  chromeBackgroundColor: 'rgba(255,255,255,0.02)',
  accentColor: '#00f5d4',
  fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
  headerFontFamily: "'Chakra Petch', ui-sans-serif, system-ui, sans-serif",
  fontSize: 12,
  headerFontSize: 10,
  wrapperBorderRadius: 0,
  headerRowBorder: true,
  rowBorder: true,
})

const KIND_FILTERS: readonly { value: ProfileKind | 'ALL'; label: string }[] = [
  { value: 'ALL', label: 'ALL' },
  { value: 'USER', label: 'USER' },
  { value: 'ORG', label: 'ORG' },
]

// Rows the infinite cache hasn't fetched yet render with `data: undefined`
// while AG Grid shows its loading placeholder — every custom renderer here
// has to fall through cleanly rather than assume its row has arrived.

function HandleCell({ value }: { value: string | undefined }) {
  if (!value) return null
  return (
    <a href={`/${value}`} className="text-aqua-500 transition hover:text-white">
      giftro.fun/{value} →
    </a>
  )
}

function OwnerCell({ data }: { data: Profile | undefined }) {
  if (!data) return null
  return data.ownerId ? (
    <span className="text-white/60">CLAIMED</span>
  ) : (
    <span className="text-white/30">UNCLAIMED</span>
  )
}

function MintedCell({ data }: { data: Profile | undefined }) {
  if (!data) return null
  if (!data.mint) return <span className="text-white/25">—</span>
  return (
    <span className="inline-flex items-center gap-1 text-aqua-500">
      <BadgeCheck className="h-3 w-3" /> MINTED
    </span>
  )
}

const COLUMNS: ColDef<Profile>[] = [
  { field: 'handle', headerName: 'HANDLE', flex: 1.3, cellRenderer: HandleCell },
  { field: 'displayName', headerName: 'DISPLAY NAME', flex: 1.2 },
  { field: 'kind', headerName: 'KIND', width: 90 },
  {
    headerName: 'SOCIALS',
    width: 100,
    valueGetter: (params) => params.data?.comms.length ?? 0,
  },
  { headerName: 'OWNER', width: 110, cellRenderer: OwnerCell },
  { headerName: 'MINTED', width: 110, cellRenderer: MintedCell },
  {
    headerName: 'CREATED',
    width: 110,
    valueGetter: (params) => params.data?.createdAt.slice(0, 10) ?? '',
  },
]

export function ProfileGrid() {
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<ProfileKind | 'ALL'>('ALL')
  // AG Grid's infinite model swallows a failed block into its own overlay, so
  // the failure is lifted out here where a retry can be offered.
  const [error, setError] = useState('')
  const gridApiRef = useRef<GridApi<Profile> | null>(null)
  // The datasource reads these at call time, so changing a filter needs no new
  // datasource object — only a forced reset of the grid's row cache. Written
  // directly by the handlers below, not derived from render, because the
  // reset fires before React has re-rendered with the new state.
  const filtersRef = useRef({ search, kind })
  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // A pending debounce outlives the input if the admin switches tabs inside the
  // dashboard, and its callback would then call `refetch` on an unmounted grid.
  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    },
    [],
  )

  const getRows = useCallback<IDatasource['getRows']>(
    async ({ startRow, successCallback, failCallback }) => {
      const { search, kind } = filtersRef.current
      const params = new URLSearchParams({
        page: String(Math.floor(startRow / PAGE_SIZE)),
        pageSize: String(PAGE_SIZE),
      })
      if (search.trim()) params.set('q', search.trim())
      if (kind !== 'ALL') params.set('kind', kind)

      const result = await api.get<{ profiles: Profile[]; total: number }>(
        `/api/admin/profiles?${params}`,
      )
      if (!result.ok) {
        setError(result.error.message)
        return failCallback()
      }
      setError('')
      successCallback(result.value.profiles, result.value.total)
    },
    [],
  )

  const datasource = useMemo<IDatasource>(() => ({ getRows }), [getRows])

  const onGridReady = useCallback(
    (event: GridReadyEvent<Profile>) => {
      gridApiRef.current = event.api
      event.api.setGridOption('datasource', datasource)
    },
    [datasource],
  )

  // Any filter change invalidates the whole cache — a new page 0 fetch, not a
  // patch of what is currently showing. Clearing the error here means a retry
  // and a filter change behave the same: ask again from a clean slate.
  const refetch = () => {
    setError('')
    gridApiRef.current?.setGridOption('datasource', datasource)
  }

  const onSearchChange = (value: string) => {
    setSearch(value)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      filtersRef.current = { ...filtersRef.current, search: value }
      refetch()
    }, 300)
  }

  const onKindChange = (value: ProfileKind | 'ALL') => {
    setKind(value)
    filtersRef.current = { ...filtersRef.current, kind: value }
    refetch()
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-white/30" />
          <input
            type="text"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search handle, name, or social..."
            className="cut-sm w-full border border-white/12 bg-black/40 py-2 pr-3 pl-8 font-data text-[13px] text-white placeholder-white/25 outline-none transition focus:border-aqua-500/45"
          />
        </div>
        <div className="flex gap-1.5">
          {KIND_FILTERS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => onKindChange(option.value)}
              aria-pressed={kind === option.value}
              className={`cut-sm border px-3 py-1.5 font-display text-[10px] tracking-[0.18em] transition ${
                kind === option.value
                  ? 'border-aqua-500/45 bg-aqua-500/12 text-aqua-500'
                  : 'border-white/10 bg-black/30 text-white/45 hover:text-white/75'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="cut-sm flex flex-wrap items-center gap-2 border border-pink-500/35 bg-pink-500/8 px-3 py-2 font-data text-[11px] text-pink-500"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 flex-1">{error}</span>
          <button
            type="button"
            onClick={refetch}
            className="cut-sm border border-pink-500/35 px-2.5 py-1 font-display text-[10px] tracking-[0.18em] transition hover:bg-pink-500/10"
          >
            RETRY
          </button>
        </div>
      )}

      <div className="cut-sm slab h-[560px] overflow-hidden">
        <AgGridReact<Profile>
          theme={theme}
          rowModelType="infinite"
          columnDefs={COLUMNS}
          cacheBlockSize={PAGE_SIZE}
          paginationPageSize={PAGE_SIZE}
          pagination
          onGridReady={onGridReady}
        />
      </div>
    </div>
  )
}
