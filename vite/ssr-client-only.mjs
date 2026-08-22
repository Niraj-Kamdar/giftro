/**
 * Keep the wallet stack out of the uploaded Worker script.
 *
 * `AccountControl` and `MintLauncher` both reach Privy, the Solana wallet
 * adapter and the Metaplex Core client through `React.lazy`, and both sit under
 * `Sheet`, which is `client:load` and therefore server-rendered. `lazy` defers
 * *execution* — neither import resolves during SSR, because the branch that
 * renders them is only reachable once a client-side session check says the
 * viewer owns the sheet. It does nothing about *size*: a Worker is uploaded as
 * one script with no runtime chunk fetching, so wrangler has to bundle every
 * module reachable by any import, static or dynamic, whether or not a request
 * ever runs it. That put ~2.6 MB of EVM-and-Solana wallet code in the Worker
 * and pushed it past the 3 MiB plan limit.
 *
 * So the SSR build resolves those modules to a stub that throws. The client
 * build is untouched and still gets the real thing, which is where the lazy
 * boundary was always doing its actual job. A module may only be listed here if
 * nothing Astro server-renders can execute it; the stubs throw rather than
 * degrade so that stops being a silent assumption.
 */

const PREFIX = '\0giftro:ssr-stub:'

/** @type {Record<string, string[]>} module path → the named exports to stub. */
const STUBBED = {
  'src/components/providers/WalletProvider.tsx': ['WalletProvider'],
  'src/components/mint/MintDialog.tsx': ['MintDialog'],
}

/** @returns {import('vite').Plugin} */
export function ssrClientOnly() {
  return {
    name: 'giftro:ssr-client-only',
    enforce: 'pre',
    // Build only. `astro dev` serves modules individually, so nothing there is
    // measured by a bundle size and the real modules cost nothing unexecuted.
    apply: 'build',

    async resolveId(source, importer, options) {
      if (!options?.ssr || source.startsWith(PREFIX)) return null

      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
      if (!resolved || resolved.external) return null

      const id = resolved.id.replace(/\\/g, '/')
      const match = Object.keys(STUBBED).find((path) => id.endsWith(path))
      return match ? PREFIX + match : null
    },

    load(id) {
      if (!id.startsWith(PREFIX)) return null

      return STUBBED[id.slice(PREFIX.length)]
        .map(
          (name) =>
            `export function ${name}() {\n` +
            `  throw new Error('${name} is client-only and was stubbed out of the SSR build.')\n` +
            `}`,
        )
        .join('\n')
    },
  }
}
