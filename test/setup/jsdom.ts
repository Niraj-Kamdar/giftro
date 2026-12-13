// The `/vitest` entry registers jest-dom's matchers on Vitest's `expect` (which
// is the only place they can go without `globals: true`) and brings their types
// along, so `toHaveValue`/`toBeDisabled` typecheck in component tests.
import '@testing-library/jest-dom/vitest'
