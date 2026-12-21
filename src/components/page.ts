// myocms:page, used as a namespace: `import * as page from 'myocms:page'`.
import { context, live } from './context'

/** The page the reader is looking at, also inside an embedded component. */
export const currentPage = live(() => context().page)

/** Where a link to page `id` goes from here: the admin, the public site or a share page. */
export function href(id: string) {
  return context().pageHref + encodeURIComponent(id)
}
