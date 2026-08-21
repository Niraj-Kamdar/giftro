// @ts-check
import { defineConfig } from 'astro/config'
import cloudflare from '@astrojs/cloudflare'
import react from '@astrojs/react'
import tailwindcss from '@tailwindcss/vite'

// `output` stays 'static' (the default). Routes that need the Worker at request
// time opt in individually with `export const prerender = false` — the landing
// page ships as static HTML, sheets and the API render per request.
export default defineConfig({
  site: 'https://giftro.fun',
  adapter: cloudflare(),
  integrations: [react()],
  vite: {
    plugins: [tailwindcss()],
    optimizeDeps: {
      // Privy code-splits its modal, so the connector screens arrive as lazy
      // chunks of an optimized dep. Nothing imports Privy until a wallet island
      // hydrates, so in dev Vite discovered it mid-session, re-bundled, and
      // renamed those chunks — leaving an already-open page importing a hash
      // that no longer exists (`ConnectionStatusScreen-…js` 404s the moment you
      // pick a wallet). Naming the entries here bundles them at server start,
      // so the chunk hashes never move under a live page.
      include: ['@privy-io/react-auth', '@privy-io/react-auth/solana'],
    },
    ssr: {
      optimizeDeps: {
        // picomatch is CommonJS, and @astrojs/internal-helpers imports it on
        // the React renderer's path. Nothing bundles it for the worker, so it
        // reaches workerd as raw CJS and its bare require() crashes the dev
        // server on startup. Pre-bundling converts it to ESM first.
        include: ['picomatch'],
      },
    },
  },
})
