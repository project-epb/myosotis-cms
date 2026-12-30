import { inSafeMode } from '../shared/safe-mode'
import type { PageMeta } from '../shared/page-meta'

// What the page hosting components tells the runtime (set on globalThis.__myo before it loads): the admin, the
// public site and share pages each fill it in. Read live, so the admin can update it as the reader navigates.

export interface MyoContext {
  site: { name: string, url: string }
  /** The page the reader is looking at: useViewingPage() in myo:context. The admin gives its id alone, to be read as it changes. */
  page: PageMeta | { id: string, properties?: undefined }
  /** Where a page link goes: `/p/` in the admin, the site's base path on the public site. */
  pageHref: string
  /** A share link's token, which lets the runtime read what the shared page shows. */
  share?: string
  /** A preview's ticket, which lets the runtime read the parts of the previewed page. */
  preview?: string
  /** No user code runs (safe mode). */
  safe?: boolean
}

declare global {
  // eslint-disable-next-line no-var
  var __myo: MyoContext | undefined
}

export function context(): MyoContext {
  return globalThis.__myo ?? { site: { name: '', url: location.origin }, page: { id: '' }, pageHref: '/p/' }
}

export function safeMode() {
  return !!context().safe || inSafeMode()
}

/**
 * An API address of the instance these modules were loaded from. Not relative to the page: another site may be
 * hosting the components, and a relative address would ask that site.
 */
export const api = (path: string) => new URL(path, import.meta.url).href

/** What the runtime's requests add to be read as this page is, as `name=value`; empty for an ordinary reader. */
export function credential() {
  const { share, preview, page } = context()
  return preview ? `preview=${encodeURIComponent(preview)}` : share ? `share=${encodeURIComponent(share)}&at=${encodeURIComponent(page.id)}` : ''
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
