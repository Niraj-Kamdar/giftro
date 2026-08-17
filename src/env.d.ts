// SESSION_SECRET is a real secret (see wrangler.jsonc), so it is deliberately
// absent from `vars` and never appears in `worker-configuration.d.ts`, which
// `wrangler types` regenerates from that file alone. Declared here instead,
// the same declaration-merging pattern `test/setup/env.d.ts` uses for
// TEST_MIGRATIONS, so it survives every `bun run cf-typegen`.

declare global {
  namespace Cloudflare {
    interface Env {
      SESSION_SECRET: string
    }
  }
}

export {}
