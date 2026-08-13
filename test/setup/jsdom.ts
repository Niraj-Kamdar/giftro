// jest-dom's bare import expects a global `expect`, which vitest only provides
// under `globals: true`. Registering the matchers explicitly keeps the tests
// importing what they use.
import * as matchers from '@testing-library/jest-dom/matchers'
import { expect } from 'vitest'

expect.extend(matchers)
