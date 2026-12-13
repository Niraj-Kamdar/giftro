// SESSION_SECRET is a real secret (see wrangler.jsonc), so it is deliberately
// absent from `vars` and never appears in `worker-configuration.d.ts`, which
// `wrangler types` regenerates from that file alone. Declared here instead,
// the same declaration-merging pattern `test/setup/env.d.ts` uses for
// TEST_MIGRATIONS, so it survives every `bun run cf-typegen`.

declare global {
  namespace Cloudflare {
    interface Env {
      SESSION_SECRET: string
      /**
       * The DAS-capable RPC the server verifies mints through. A secret for the
       * same reason as above — provider endpoints carry their API key in the
       * URL — so it is declared here rather than in `wrangler.jsonc`.
       */
      SOLANA_RPC_URL: string
      /**
       * Keys the visitor hash in profile analytics, so the stored pseudonym is
       * not reversible without it. Optional: when unset the handler uses
       * SESSION_SECRET with domain separation, and in dev a fixed string. Set
       * it with `wrangler secret put ANALYTICS_SALT` -- a deploy syncs `vars`
       * over a secret of the same name, which is why it is not in wrangler.jsonc.
       */
      ANALYTICS_SALT?: string
      /**
       * The Workers Static Assets binding — serves everything under `public/`
       * and the Vite build's own asset output. Injected automatically by
       * `@astrojs/cloudflare` at build time, so it never appears in
       * `wrangler.jsonc` and `wrangler types` cannot see it either.
       *
       * This is why uploaded media lives under a different binding name: R2 is
       * `MEDIA` (see `wrangler.jsonc`). Two bindings cannot share the name
       * `ASSETS`, and this one is what the adapter's entrypoint fetches.
       */
      ASSETS: Fetcher
      /**
       * The Cloudflare Images binding. The adapter injects it when the image
       * service is the binding-based one (the default), but `wrangler types`
       * only sees `wrangler.jsonc`, where an injected binding never appears --
       * hence the optional declaration. Absent means `/media` serves the
       * original bytes, which is what local dev and the tests do.
       */
      IMAGES?: import('./lib/media/variants').ImagesBindingLike
    }
  }

  namespace App {
    interface Locals {
      /**
       * Who Access verified for an admin request: the email from the Access
       * token, or 'dev' under the local bypass. `null` when Access identified
       * no person (e.g. a service token with no email).
       *
       * Set by `src/middleware.ts` after the gate, read by admin route files to
       * attribute a decision. A client can never supply it.
       */
      adminActor: string | null
    }
  }
}

export {}
