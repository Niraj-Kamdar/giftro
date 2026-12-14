/**
 * F-139 guard: the audited surfaces stay free of physical-direction utilities.
 *
 * The RTL audit is worth exactly as much as its next regression. A new
 * `pl-4` or `text-right` looks fine in English and silently breaks Arabic, so
 * this walks the owned files and fails on the same token families the audit
 * converted: side margins/padding, positioned left/right, text alignment,
 * one-sided borders and corners, floats, origins, and `space-x`/`divide-x`
 * (which are physical margins under the hood).
 *
 * A genuine exception goes in `EXCEPTIONS` (test/helpers/rtl.ts) with a
 * reason. An exception that no longer matches anything fails too, so the list
 * cannot rot into a set of permanent free passes.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  auditedFiles,
  EXCEPTIONS,
  physicalTokens,
  ROOT,
  scan,
  type Exception,
} from '../helpers/rtl'

const sources = () =>
  auditedFiles().map((file) => ({ file, source: readFileSync(join(ROOT, file), 'utf8') }))

const describeHits = (hits: { file: string; line: number; token: string }[]) =>
  hits.map((hit) => `${hit.file}:${hit.line}  ${hit.token}`).join('\n')

describe('RTL direction guard', () => {
  it('keeps the audited surfaces free of physical-direction utilities', () => {
    const hits = scan(sources())
    expect(
      hits,
      `Convert these to logical utilities (or allowlist with a reason):\n${describeHits(hits)}`,
    ).toEqual([])
  })

  it('keeps the allowlist honest: every exception still matches something', () => {
    const raw = sources().flatMap(({ file, source }) => physicalTokens(source, file))

    for (const exception of EXCEPTIONS) {
      const matched = raw.some(
        (hit) => hit.file === exception.file && hit.token === exception.token,
      )
      expect(
        matched,
        `stale exception: ${exception.file} ${exception.token} (${exception.reason})`,
      ).toBe(true)
    }
  })
})

describe('the guard itself', () => {
  it('catches every physical family', () => {
    const source = [
      '<div class="ml-2 -mr-1 pl-[3px] pr-4 left-0 -right-1/2 text-left text-right border-l border-r-2 float-left rounded-l rounded-tr space-x-2 divide-x-2" />',
      "<span style={{ marginLeft: 4, paddingRight: 8, textAlign: 'right' }} />",
    ].join('\n')

    expect(physicalTokens(source).map((hit) => hit.token)).toEqual([
      'ml-2',
      '-mr-1',
      'pl-[3px]',
      'pr-4',
      'left-0',
      '-right-1/2',
      'text-left',
      'text-right',
      'float-left',
      'border-l',
      'border-r',
      'rounded-l',
      'rounded-tr',
      'space-x-2',
      'divide-x-2',
      'marginLeft',
      'paddingRight',
      "textAlign: 'right'",
    ])
  })

  it('does not mistake lookalike utilities or prose for a direction', () => {
    const source = [
      '<div class="border-lavender-500 rounded-lg text-balance justify-start ms-2 pe-4 start-0 border-s" />',
      '// what is left is the icon, and the right button already selected',
    ].join('\n')

    expect(physicalTokens(source)).toEqual([])
  })

  it('drops an allowlisted hit and reports the rest', () => {
    const files = [
      { file: 'src/components/Avatar.tsx', source: '<i class="left-1/2 -translate-x-1/2" />' },
    ]
    const exceptions: Exception[] = [
      { file: 'src/components/Avatar.tsx', token: 'left-1/2', reason: 'centering is symmetric' },
    ]

    // `-translate-x-1/2` is not in a scanned family; only the left edge is.
    expect(scan(files, exceptions)).toEqual([])
    expect(scan(files, []).map((hit) => hit.token)).toEqual(['left-1/2'])
  })
})
