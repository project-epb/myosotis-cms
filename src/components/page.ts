// myocms:page: `currentPage` is the page the reader is looking at, also inside an embedded component.
import { context, live } from './context'

export const currentPage = live(() => context().page)
