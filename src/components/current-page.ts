// myocms:current-page: the page the reader is looking at, also inside an embedded component.
import { context, live } from './context'

export default live(() => context().page)
