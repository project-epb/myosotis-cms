/** What a component knows of a page: the one being read (`useViewingPage`) or another (`usePage`). */
export interface PageMeta {
  id: string, title: string, slug: string | null
  icon: { type: 'image', url: string } | { type: 'emoji', value: string } | null
  cover: string | null, description: string | null, updatedAt: number
  /** By name, valued as in the CMS API; one left empty is not there at all. */
  properties: Record<string, unknown>
}

/** Stands for a page that does not exist or may not be read: the two are not told apart. */
export const NO_PAGE: PageMeta = { id: '', title: '', slug: null, icon: null, cover: null, description: null, updatedAt: 0, properties: {} }
