// myo:context: where the component is running, like Astro's `context` / `Astro` object.
import { context, live } from './context'

/** The site the page is read on: `{ name, url }`. */
export const site = live(() => context().site)

/** The page the reader is looking at, also inside an embedded component. */
export const currentPage = live(() => context().page)

/** Where a link to a page (id or slug) goes from here: the admin, the public site or a share page. */
export function href(ref: string) {
  return context().pageHref + encodeURIComponent(ref)
}
