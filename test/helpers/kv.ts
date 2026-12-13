/**
 * An in-memory stand-in for the SESSION KV binding, for tests that need a
 * store but not a Worker. `puts` keeps the TTLs so a test can assert them.
 */

import type { KvLike } from '../../src/lib/security/kv'

export type MemoryKv = KvLike & {
  data: Map<string, string>
  puts: { key: string; value: string; ttl?: number }[]
}

export function memoryKv(): MemoryKv {
  const data = new Map<string, string>()
  const puts: { key: string; value: string; ttl?: number }[] = []

  return {
    data,
    puts,
    get: async (key) => data.get(key) ?? null,
    put: async (key, value, options) => {
      data.set(key, value)
      puts.push({ key, value, ttl: options?.expirationTtl })
    },
  }
}
