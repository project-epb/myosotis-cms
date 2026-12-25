// myo:context: where the component is running, like Astro's `context` / `Astro` object.
import { context, live } from './context'

export { usePage, useViewingPage } from './pages'

/** The site the page is read on: `{ name, url }`. */
export const site = live(() => context().site)

/** Where a link to page `id` goes from here: the admin, the public site or a share page. */
export function href(id: string) {
  return context().pageHref + encodeURIComponent(id)
}
