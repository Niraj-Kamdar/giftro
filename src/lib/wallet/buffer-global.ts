// A browser `Buffer`, because the Solana stack assumes Node's.
//
// Privy's `signMessage` reaches for a bare `Buffer` when it encodes what it is
// about to sign, and so does part of the wallet adapter. Vite externalises the
// `buffer` builtin for the browser rather than polyfilling it, so that lookup
// throws `Buffer is not defined` — and Privy throws it inside a `new Promise`
// executor it never rejects, so the caller does not get an error, it gets a
// promise that never settles. That is what "stuck on SIGNING IN" was: not a
// wallet that refused, a signature that never came back.
//
// Imported for its side effect by `WalletProvider`, the one place the wallet
// stack boots, so no page that does not touch a wallet pays for it.

import { Buffer } from 'buffer'

declare global {
  var Buffer: typeof import('buffer').Buffer
}

// Never clobber a real one: workerd with `nodejs_compat` already has Buffer,
// and this module is reachable from a server-rendered island.
globalThis.Buffer ??= Buffer
