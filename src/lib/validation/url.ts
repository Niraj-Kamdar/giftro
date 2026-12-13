/**
 * What the sheet may put into an `href` or an `src`.
 *
 * Two shapes are accepted, and nothing else:
 *   * an absolute http(s) URL -- a link out,
 *   * a `/media/...` path -- our own R2-backed upload.
 *
 * This is the allowlist, not a blocklist: `javascript:`, `data:`, `vbscript:`
 * and every other scheme simply does not match. It is applied on the way in
 * (the validator rejects the write) and again on the way out (the sheet never
 * renders a stored value it has not re-checked), because a row can predate the
 * rule that now governs it.
 */

const HTTP_URL = /^https?:\/\/[^\s]+$/i
const MEDIA_PATH = /^\/media\/[A-Za-z0-9/_.-]+$/

/** Absolute web URL only. */
export function isHttpUrl(value: string): boolean {
  return value.length <= 2048 && HTTP_URL.test(value)
}

/** A web URL, or a path under our own media route. */
export function isMediaUrl(value: string): boolean {
  return value.length <= 2048 && (HTTP_URL.test(value) || MEDIA_PATH.test(value))
}

/** `null` for anything unsafe, so a renderer can hand the result straight to JSX. */
export function safeHttpUrl(value: string | null | undefined): string | null {
  return value && isHttpUrl(value) ? value : null
}

export function safeMediaUrl(value: string | null | undefined): string | null {
  return value && isMediaUrl(value) ? value : null
}
