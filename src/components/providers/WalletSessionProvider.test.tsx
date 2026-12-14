// The two halves of the wallet session that are easy to get wrong and
// impossible to see in a type: an embedded wallet has to sign itself in, and
// LOG OUT has to stay logged out.
//
// Both SDKs are mocked because neither can boot in jsdom — Privy wants an
// iframe and the adapter wants a browser extension — and neither is what is
// under test here. What is under test is the reconciliation between them,
// which is this file's whole reason to exist.

import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const privy = {
  authenticated: false,
  wallets: [] as { address: string }[],
  walletsReady: true,
  logout: vi.fn(),
  signMessage: vi.fn(),
  signTransaction: vi.fn(),
}

const adapter = {
  publicKey: null as { toBase58: () => string } | null,
  connecting: false,
  signMessage: vi.fn(),
  disconnect: vi.fn(),
}

vi.mock('@privy-io/react-auth', () => ({
  usePrivy: () => ({ authenticated: privy.authenticated, logout: privy.logout }),
}))

vi.mock('@privy-io/react-auth/solana', () => ({
  useWallets: () => ({ wallets: privy.wallets, ready: privy.walletsReady }),
  useSignMessage: () => ({ signMessage: privy.signMessage }),
  useSignTransaction: () => ({ signTransaction: privy.signTransaction }),
}))

vi.mock('@solana/wallet-adapter-react', () => ({ useWallet: () => adapter }))

// The picker renders a whole wallet list; that it opened is all that matters.
vi.mock('../auth/ConnectModal', () => ({
  ConnectModal: () => <div data-testid="picker" />,
}))

// Real base58, not readable placeholders: the provider parses the embedded
// wallet's address into a `PublicKey` to build a transaction signer, and a
// string that is not an address throws where it does it.
const EMBEDDED = 'EN8Q2HnRxJYsnacmf6hRkbK3nqAHE2ajaFdttHjcoEft'
const PHANTOM = '7xVr9SGTgVmHW6vgDC2cE9CyV6jSfFVD7rzkLGaBGd5G'

/** What the server would say, driven by whether a session cookie exists. */
let cookieAddress: string | null = null
let requests: string[] = []

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

beforeEach(() => {
  cookieAddress = null
  requests = []
  privy.authenticated = false
  privy.wallets = []
  privy.walletsReady = true
  privy.logout.mockReset().mockResolvedValue(undefined)
  privy.signMessage.mockReset().mockResolvedValue({ signature: new Uint8Array([1, 2, 3]) })
  adapter.publicKey = null
  adapter.connecting = false
  // Disconnecting really does clear the key, and the picker's visibility turns
  // on exactly that — a mock that only resolved would hide the bug it is here
  // to catch.
  adapter.disconnect.mockReset().mockImplementation(async () => {
    adapter.publicKey = null
  })

  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input)
      requests.push(`${init?.method ?? 'GET'} ${path}`)

      if (path.endsWith('/api/auth/session')) {
        return Promise.resolve(
          cookieAddress
            ? json({ address: cookieAddress, profile: null })
            : json({ error: { code: 'UNAUTHORIZED', message: 'No session.' } }, 401),
        )
      }
      if (path.endsWith('/api/auth/nonce')) {
        return Promise.resolve(json({ nonce: 'n0nce', issuedAt: new Date().toISOString() }))
      }
      if (path.endsWith('/api/auth/verify')) {
        cookieAddress = EMBEDDED
        return Promise.resolve(json({ address: EMBEDDED }))
      }
      if (path.endsWith('/api/auth/logout')) {
        cookieAddress = null
        return Promise.resolve(new Response(null, { status: 204 }))
      }
      throw new Error(`unexpected request: ${path}`)
    }),
  )
})

afterEach(() => {
  // Not automatic without vitest's `globals`, and every test here mounts, so
  // the second one would otherwise find two of each probe in the document.
  cleanup()
  vi.unstubAllGlobals()
})

/**
 * A fresh module graph per mount: `useSession` is a module-level store, so
 * without this the second test would start already signed in from the first.
 */
async function mount() {
  vi.resetModules()
  const { WalletSessionProvider } = await import('./WalletSessionProvider')
  const { useWalletSession } = await import('../../hooks/useWalletSession')

  function Probe({ poke, onPoke }: { poke: number; onPoke: () => void }) {
    const session = useWalletSession()
    const [switchError, setSwitchError] = useState('—')
    return (
      <>
        <output data-testid="address">{session.address ?? '—'}</output>
        <output data-testid="wallet">{session.walletAddress ?? '—'}</output>
        <output data-testid="connected">{String(session.connected)}</output>
        <output data-testid="signer">{session.signer ? 'yes' : 'no'}</output>
        <output data-testid="mismatched">{String(session.mismatched)}</output>
        <output data-testid="signing">{String(session.signingIn)}</output>
        <output data-testid="switch-error">{switchError}</output>
        <output data-testid="poke">{poke}</output>
        <button type="button" onClick={() => void session.signOut()}>
          log out
        </button>
        <button type="button" onClick={onPoke}>
          poke
        </button>
        <button
          type="button"
          onClick={() => {
            setSwitchError('—')
            void session
              .switchWallet()
              .catch((err: unknown) => setSwitchError(err instanceof Error ? err.message : 'x'))
          }}
        >
          switch
        </button>
      </>
    )
  }

  /** The poke state lives above the provider, so it re-renders the provider too. */
  function Host() {
    const [poke, setPoke] = useState(0)
    return (
      <WalletSessionProvider connectError="" clearConnectError={() => {}}>
        <Probe poke={poke} onPoke={() => setPoke((n) => n + 1)} />
      </WalletSessionProvider>
    )
  }

  return render(<Host />)
}

const signedInAs = async (address: string) =>
  waitFor(() => expect(screen.getByTestId('address').textContent).toBe(address))

describe('the embedded wallet', () => {
  it('signs itself in, with nothing to press', async () => {
    privy.authenticated = true
    privy.wallets = [{ address: EMBEDDED }]

    await mount()

    await signedInAs(EMBEDDED)
    expect(privy.signMessage).toHaveBeenCalledTimes(1)
  })

  it('signs without a wallet UI — the whole point of not asking', async () => {
    privy.authenticated = true
    privy.wallets = [{ address: EMBEDDED }]

    await mount()
    await signedInAs(EMBEDDED)

    expect(privy.signMessage.mock.calls[0][0].options).toEqual({
      uiOptions: { showWalletUIs: false },
    })
  })

  it('waits for the wallet to finish initialising rather than signing early', async () => {
    privy.authenticated = true
    privy.wallets = [{ address: EMBEDDED }]
    privy.walletsReady = false

    await mount()

    await waitFor(() => expect(requests).toContain('GET /api/auth/session'))
    expect(privy.signMessage).not.toHaveBeenCalled()
  })

  it('does not sign again for a wallet that already has a session', async () => {
    cookieAddress = EMBEDDED
    privy.authenticated = true
    privy.wallets = [{ address: EMBEDDED }]

    await mount()
    await signedInAs(EMBEDDED)

    expect(privy.signMessage).not.toHaveBeenCalled()
  })
})

describe('an external wallet', () => {
  it('is never asked to sign unprompted — that would be a popup nobody opened', async () => {
    adapter.publicKey = { toBase58: () => PHANTOM }

    await mount()

    await waitFor(() => expect(requests).toContain('GET /api/auth/session'))
    expect(adapter.signMessage).not.toHaveBeenCalled()
    expect(screen.getByTestId('address').textContent).toBe('—')
  })
})

// Switching accounts inside Phantom is not something this app can see happen,
// only something it can notice afterwards — including one page load later,
// which is what this is.
describe('a wallet that changed account underneath us', () => {
  beforeEach(() => {
    cookieAddress = EMBEDDED
    adapter.publicKey = { toBase58: () => PHANTOM }
  })

  it('is reported, rather than quietly resolved either way', async () => {
    await mount()

    await waitFor(() => expect(screen.getByTestId('mismatched').textContent).toBe('true'))
    expect(screen.getByTestId('wallet').textContent).toBe(PHANTOM)
  })

  it('leaves the session on the cookie, which is what the API checks', async () => {
    await mount()

    await waitFor(() => expect(screen.getByTestId('mismatched').textContent).toBe('true'))
    expect(screen.getByTestId('address').textContent).toBe(EMBEDDED)
    // Signing somebody in as a wallet they never asked to use would be the
    // worst possible reading of "the address changed".
    expect(adapter.signMessage).not.toHaveBeenCalled()
  })

  it('is not claimed when nothing is signed in', async () => {
    cookieAddress = null

    await mount()

    await waitFor(() => expect(requests).toContain('GET /api/auth/session'))
    expect(screen.getByTestId('mismatched').textContent).toBe('false')
  })
})

// A wallet disconnecting is not the same event as the session ending. The
// cookie is the API's identity and stays valid; the signer is the wallet's and
// must go. Conflating them either logs somebody out for unplugging a key, or
// leaves a mint dialog believing it can sign.
describe('a wallet that disconnects', () => {
  it('keeps the cookie session but drops the signer', async () => {
    privy.authenticated = true
    privy.wallets = [{ address: EMBEDDED }]
    await mount()
    await signedInAs(EMBEDDED)
    expect(screen.getByTestId('signer').textContent).toBe('yes')

    // What the wallet extension does on its own; nothing here asked for it.
    privy.authenticated = false
    privy.wallets = []
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'poke' }))
    })

    // Still a valid identity for the API...
    expect(screen.getByTestId('address').textContent).toBe(EMBEDDED)
    // ...but nothing can sign, and the UI is told both facts separately.
    expect(screen.getByTestId('connected').textContent).toBe('false')
    expect(screen.getByTestId('signer').textContent).toBe('no')
    expect(screen.getByTestId('mismatched').textContent).toBe('false')
  })
})

// The picker is hidden for as long as a wallet is connected, so "drop this one
// and pick another" is a sequence, not two independent calls. Every test here
// fails if the two halves are allowed to overlap.
describe('switching wallets', () => {
  const signedInEmbedded = async () => {
    privy.authenticated = true
    privy.wallets = [{ address: EMBEDDED }]
    await mount()
    await signedInAs(EMBEDDED)
  }

  const clickSwitch = async () => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'switch' }))
    })
  }

  it('opens the picker once the old wallet is really gone', async () => {
    await signedInEmbedded()
    // What a real logout does, and what the picker's visibility depends on.
    privy.logout.mockImplementation(async () => {
      privy.authenticated = false
      privy.wallets = []
    })

    await clickSwitch()

    await waitFor(() => expect(screen.getByTestId('picker')).toBeTruthy())
    expect(screen.getByTestId('address').textContent).toBe('—')
    expect(requests).toContain('POST /api/auth/logout')
    expect(adapter.disconnect).toHaveBeenCalled()
  })

  it('does not open it while Privy is still holding the embedded wallet', async () => {
    await signedInEmbedded()
    privy.logout.mockImplementation(() => new Promise<void>(() => {}))

    await clickSwitch()

    // Opening now would render nothing at all: the embedded wallet still
    // counts as connected, and that is the condition the picker hides on.
    expect(screen.queryByTestId('picker')).toBeNull()
  })

  // A refusal rather than a hang, because the two end in the same place and
  // only this one can be asserted without fake timers — which deadlock against
  // `waitFor` here, and take the rest of the file down with them when the
  // aborted test never reaches its cleanup. The hang is what the timeout is
  // for; that it does not open a picker meanwhile is the test above.
  it('says so rather than opening nothing when the old wallet will not let go', async () => {
    await signedInEmbedded()
    privy.logout.mockRejectedValue(new Error('privy is having a day'))

    await clickSwitch()

    await waitFor(() =>
      expect(screen.getByTestId('switch-error').textContent).toMatch(/could not disconnect/i),
    )
    expect(screen.queryByTestId('picker')).toBeNull()
  })

  it('drops our session even when the wallet is external and Privy is idle', async () => {
    adapter.publicKey = { toBase58: () => PHANTOM }
    cookieAddress = PHANTOM

    await mount()
    await signedInAs(PHANTOM)
    await clickSwitch()

    await waitFor(() => expect(screen.getByTestId('picker')).toBeTruthy())
    expect(privy.logout).not.toHaveBeenCalled()
    expect(screen.getByTestId('address').textContent).toBe('—')
  })
})

describe('logging out', () => {
  it('stays out, even though the wallet is still sitting there', async () => {
    privy.authenticated = true
    privy.wallets = [{ address: EMBEDDED }]

    await mount()
    await signedInAs(EMBEDDED)

    // Privy's own logout is the slow half and this one never lands, which is
    // exactly when an automatic sign-in would undo the click.
    privy.logout.mockImplementation(() => new Promise<void>(() => {}))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'log out' }))
    })

    await waitFor(() => expect(screen.getByTestId('address').textContent).toBe('—'))
    expect(privy.signMessage).toHaveBeenCalledTimes(1)
  })

  it('drops our cookie even when Privy refuses to log out', async () => {
    privy.authenticated = true
    privy.wallets = [{ address: EMBEDDED }]

    await mount()
    await signedInAs(EMBEDDED)

    privy.logout.mockRejectedValue(new Error('privy is having a day'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'log out' }))
    })

    await waitFor(() => expect(screen.getByTestId('address').textContent).toBe('—'))
    expect(requests).toContain('POST /api/auth/logout')
  })
})

// The session is an HttpOnly cookie. Nothing the client stores may duplicate
// it: localStorage survives the cookie's expiry and is readable by any script
// on the origin, and a token in the URL leaks through history, logs and
// referrers. The mint flow's pending-confirmation entry is the one deliberate
// localStorage use, and it is keyed to a mint, not an identity.
describe('auth material persistence', () => {
  it('leaves localStorage, sessionStorage and the URL untouched after sign-in', async () => {
    localStorage.clear()
    sessionStorage.clear()
    window.history.replaceState(null, '', '/app?tab=quests#top')

    privy.authenticated = true
    privy.wallets = [{ address: EMBEDDED }]

    await mount()
    await signedInAs(EMBEDDED)

    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
    expect(window.location.pathname).toBe('/app')
    expect(window.location.search).toBe('?tab=quests')
    expect(window.location.hash).toBe('#top')

    window.history.replaceState(null, '', '/')
  })
})
