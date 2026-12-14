// Types for scripts/lib/api-surface.mjs, which is JavaScript so it runs under
// bun without a build step. Kept beside it so the contract test and the docs
// generator can share the route inventory without implicit `any`s.

export type ApiRoute = { file: string; path: string; methods: string[] }
export type OutOfScope = { prefix: string; reason: string }

export const METHODS: readonly string[]
export function routeFiles(dir: string): string[]
export function routePath(file: string, apiDir: string): string
export function exportedMethods(file: string): string[]
export function routeInventory(apiDir: string): ApiRoute[]
export const OUT_OF_SCOPE: OutOfScope[]
export function outOfScopeReason(path: string): string | undefined
