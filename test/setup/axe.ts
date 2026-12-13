// One accessibility assertion for the component project.
//
// jest-axe is just a thin wrapper over axe-core, and this file is the whole of
// that wrapper: run axe on a rendered container and fail with a summary a
// person can act on. Two rules are turned off because jsdom has no layout
// engine or canvas, so axe cannot compute them there:
//
//   * color-contrast needs real painted colours and measured font sizes;
//   * region wants the page landmarks a single component test never renders;
//   * page-has-heading-one and landmark-one-main judge a whole document, and a
//     panel is a fragment of one (its h2 is correct; there is no h1 to have).
//
// Everything else runs, which is the point: a heading order, a control with no
// accessible name or an ARIA attribute on the wrong role still fails.

import axe from 'axe-core'
import { expect } from 'vitest'

export async function expectNoA11yViolations(container: Element): Promise<void> {
  const { violations } = await axe.run(container, {
    rules: {
      'color-contrast': { enabled: false },
      region: { enabled: false },
      'page-has-heading-one': { enabled: false },
      'landmark-one-main': { enabled: false },
    },
  })

  const summary = violations
    .map((violation) => `${violation.id}: ${violation.help} (${violation.nodes.length} node(s))`)
    .join('\n')

  expect(violations, summary || undefined).toHaveLength(0)
}
