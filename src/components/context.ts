// What the page hosting components tells the runtime (set on globalThis.__myo before it loads): the admin, the
// public site and share pages each fill it in. Read live, so the admin can update it as the reader navigates.

export interface MyoContext {
  site: { name: string, url: string }
  /** The page the reader is looking at: myocms:current-page. */
  page: { id: string, title: string, slug: string | null }
  /** Where a page link goes: `/p/` in the admin, the site's base path on the public site. */
  pageHref: string
  /** A share link's token, which lets the runtime read the shared root page. */
  share?: string
  /** No user code runs (safe mode). */
  safe?: boolean
}

declare global {
  // eslint-disable-next-line no-var
  var __myo: MyoContext | undefined
}

export function context(): MyoContext {
  return globalThis.__myo ?? { site: { name: '', url: location.origin }, page: { id: '', title: '', slug: null }, pageHref: '/p/' }
}

export const SAFE_MODE_KEY = 'myo:safemode'
export function safeMode() {
  try { return !!context().safe || localStorage.getItem(SAFE_MODE_KEY) === '1' } catch { return !!context().safe }
}

/** A live view of part of the context, for modules evaluated once but read after the reader navigates. */
export function live<T extends object>(read: () => T): T {
  return new Proxy({} as T, {
    get: (_, k) => (read() as Record<PropertyKey, unknown>)[k],
    has: (_, k) => k in read(),
    ownKeys: () => Reflect.ownKeys(read()),
    getOwnPropertyDescriptor: (_, k) => ({ value: (read() as Record<PropertyKey, unknown>)[k], enumerable: true, configurable: true }),
  })
}
