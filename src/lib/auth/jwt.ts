/**
 * The base64url + JSON decode a JWT's header/payload segments need — shared
 * by every verifier in this directory (RS256 for Access, ES256 for Privy),
 * since neither the encoding nor the JSON parsing depends on the algorithm.
 */

export function decodeBase64Url(part: string): ArrayBuffer {
  const padded = part.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, '='))

  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes.buffer
}

export function decodeJson(part: string): Record<string, unknown> | null {
  try {
    return JSON.parse(new TextDecoder().decode(decodeBase64Url(part))) as Record<string, unknown>
  } catch {
    return null
  }
}
