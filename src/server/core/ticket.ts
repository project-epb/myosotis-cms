// Signed tickets: base64url(JSON payload) + "." + base64url(HMAC). The ticket is the credential; nothing is stored.

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), ch => ch.charCodeAt(0))

/** A key per purpose, derived from the auth secret: a ticket is never valid for another purpose, nor as a session signature. */
async function ticketKey(secret: string, purpose: string) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: new TextEncoder().encode(purpose) },
    base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign', 'verify'])
}

export async function signTicket(secret: string, purpose: string, payload: object) {
  const body = b64url(new TextEncoder().encode(JSON.stringify(payload)))
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await ticketKey(secret, purpose), new TextEncoder().encode(body)))
  return `${body}.${b64url(sig)}`
}

/** The payload, or null when the signature does not match. Expiry is the caller's to check. */
export async function verifyTicket<T>(secret: string, purpose: string, ticket: string): Promise<T | null> {
  const [body, sig] = ticket.split('.')
  try {
    if (!body || !sig || !await crypto.subtle.verify('HMAC', await ticketKey(secret, purpose), unb64url(sig), new TextEncoder().encode(body))) return null
    return JSON.parse(new TextDecoder().decode(unb64url(body))) as T
  } catch { return null }
}
