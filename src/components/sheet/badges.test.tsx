// The badge wall renders third-party claims: name, issuer and the Aura each
// kind is worth. Everything it shows comes from props, so no Worker is needed.

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { BadgeOnSheet } from '../../lib/db/badge'
import { expectNoA11yViolations } from '../../../test/setup/axe'
import { BadgeWall } from './badges'

const FIXED = '2026-08-01T00:00:00.000Z'

const badge = (fields: Partial<BadgeOnSheet> = {}): BadgeOnSheet => ({
  id: 'b1',
  kind: 'AWARD',
  name: 'BEST IN SHOW',
  issuerHandle: 'superteam-th',
  issuerVerified: true,
  issuedAt: FIXED,
  ...fields,
})

afterEach(cleanup)

describe('BadgeWall', () => {
  it('renders each badge with its issuer, link and Aura', () => {
    render(
      <BadgeWall
        badges={[
          badge(),
          badge({ id: 'b2', kind: 'ATTENDANCE', name: 'DEVCON 2026', issuerVerified: false }),
        ]}
      />,
    )

    expect(screen.getByText('BEST IN SHOW')).toBeTruthy()
    expect(screen.getByText('DEVCON 2026')).toBeTruthy()
    expect(screen.getAllByText('@superteam-th')).toHaveLength(2)

    const links = screen.getAllByRole('link')
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/badge/b1', '/badge/b2'])

    // 500 for the award plus 100 for attendance, in the panel head.
    expect(screen.getByText('2 · 600 AURA')).toBeTruthy()
  })

  it('shows the empty state when nothing was issued', () => {
    render(<BadgeWall badges={[]} />)
    expect(screen.getByText(/nothing issued yet/i)).toBeTruthy()
  })

  it('has no axe violations', async () => {
    const { container } = render(<BadgeWall badges={[badge()]} />)
    await expectNoA11yViolations(container)
  })
})
