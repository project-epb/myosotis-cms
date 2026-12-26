import type { ContentModel } from './model'

/** What a component knows of a page: the one being read (`useViewingPage`) or another (`usePage`). */
export interface PageMeta {
  id: string, title: string, slug: string | null
  icon: { type: 'image', url: string } | { type: 'emoji', value: string } | null
  cover: string | null, description: string | null
  kind: 'page' | 'collection', contentModel: ContentModel
  /** Milliseconds. */
  createdAt: number, updatedAt: number
  /** By name, valued as in the CMS API; one left empty is not there at all. */
  properties: Record<string, unknown>
}

/** What the browser calls a page of a site. The home page usually is what the site is named after: said once. */
export function documentTitle(page: string, site: string) {
  const title = page.trim() || '未命名', name = site.trim()
  return !name || name === title ? title : `${title} · ${name}`
}

/** Stands for a page that does not exist or may not be read: the two are not told apart. */
export const NO_PAGE: PageMeta = { id: '', title: '', slug: null, icon: null, cover: null, description: null, kind: 'page', contentModel: 'markdown', createdAt: 0, updatedAt: 0, properties: {} }
