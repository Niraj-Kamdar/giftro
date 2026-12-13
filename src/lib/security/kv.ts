/**
 * The slice of a KV namespace this codebase actually uses.
 *
 * Narrower than `KVNamespace` on purpose: rate-limit counters and spent auth
 * nonces need get/put with a TTL and nothing else, and a two-method interface
 * is trivial to fake in a test. A real `KVNamespace` satisfies it structurally,
 * so production passes the SESSION binding unchanged.
 */
export type KvLike = {
  get(key: string): Promise<string | null>
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>
}
