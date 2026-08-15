import { usePrivy } from '@privy-io/react-auth'
import { useWallets } from '@privy-io/react-auth/solana'

export type WalletSession = {
  ready: boolean
  authenticated: boolean
  walletAddress: string | null
  connect: () => void
  disconnect: () => Promise<void>
}

/** Must be called under `WalletProvider`. */
export function useWalletSession(): WalletSession {
  const { ready, authenticated, login, logout } = usePrivy()
  const { wallets } = useWallets()

  return {
    ready,
    authenticated,
    walletAddress: wallets[0]?.address ?? null,
    connect: () => login(),
    disconnect: logout,
  }
}
