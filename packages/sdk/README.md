# @giftro/sdk

Typed TypeScript client for the Giftro public API v1 (profiles, badges, orgs,
search), authenticated with an API key.

```ts
import { GiftroClient } from '@giftro/sdk'

const giftro = new GiftroClient({ apiKey: process.env.GIFTRO_API_KEY! })
const profile = await giftro.getProfile('niraj')
```

- Full guide: [`docs/sdk.md`](../../docs/sdk.md)
- Sandbox status: [`docs/sandbox.md`](../../docs/sandbox.md)
- API reference: [`docs/api.md`](../../docs/api.md)

Build with `bun run build`; the package ships `dist/` and its declarations.
