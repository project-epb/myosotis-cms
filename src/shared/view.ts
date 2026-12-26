import { UPLOAD, fileIdOf } from './file-ref'
import { COVER_FROM_BODY, COVER_FROM_PAGE, cropPosition, fileUrl, listOf, type Face, type Props, type ViewDef } from './model'

/** A collection member as views list it. Filters, sorts and paging run in SQL (server/core/collections). */
export interface Row {
  id: string
  title: string
  slug: string | null
  isPublic: boolean
  createdAt: number
  updatedAt: number
  props: Props
  /** First uploaded image in the body, by file id. */
  coverFile?: string | null
  /** The image that stands for the page: its cover, else that one. A `upload:<id>` or an address. */
  image?: string | null
  /** That cover's position set by hand, else null. */
  imagePosition?: number | null
  /** The faces in the row's pictures, by file id: those of `image`, `coverFile` and the first of each files property. */
  faces?: Record<string, Face>
}

/** The picture a gallery shows for a member, and where to crop it; no `url` when it has none. */
export function galleryCover(view: ViewDef, r: Pick<Row, 'props' | 'coverFile' | 'image' | 'imagePosition' | 'faces'>): { url: string | null, position: string } {
  const property = view.cover && listOf(r.props[view.cover])[0]
  const image = view.cover === COVER_FROM_BODY ? r.coverFile && `${UPLOAD}${r.coverFile}` : view.cover === COVER_FROM_PAGE ? r.image : property && `${UPLOAD}${property}`
  const file = image ? fileIdOf(image) : null
  return { url: file ? fileUrl(file, 800) : image || null, position: cropPosition('card', view.cover === COVER_FROM_PAGE ? r.imagePosition : null, file ? r.faces?.[file] : null) }
}
