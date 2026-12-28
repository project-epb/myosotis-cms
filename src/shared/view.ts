import { UPLOAD, fileIdOf } from './file-ref'
import { COVER_FROM_BODY, COVER_FROM_PAGE, SYSTEM_FIELDS, SYS_CREATED, SYS_IMAGES, SYS_UPDATED, cropPosition, fileUrl, listOf, type CollectionSchema, type Face, type PropertyDef, type PropValue, type Props, type ViewDef } from './model'
import { formatTime } from './time'

/** A collection member as views list it. Filters, sorts and paging run in SQL (server/core/collections). */
export interface Row {
  id: string
  title: string
  slug: string | null
  isPublic: boolean
  createdAt: number
  updatedAt: number
  /** Different pictures in the body. */
  images: number
  props: Props
  /** Its place in the manual order. */
  sortKey?: string
  /** The body's first picture that can stand for the page, else its first video whose cover can, by file id. */
  coverFile?: string | null
  /** The image that stands for the page: its cover, else that one. A `upload:<id>` or an address. */
  image?: string | null
  /** That cover's position set by hand, else null. */
  imagePosition?: number | null
  /** The faces in the row's pictures, by file id: those of `image`, `coverFile` and the first of each files property. */
  faces?: Record<string, Face>
  /** Files among those that cannot be shown as a picture: a video without a cover, a document. */
  noPicture?: string[]
}

/** The properties and system fields a view shows, in its order; an id that names neither (a deleted property) is left out. */
export const columnsOf = (view: Pick<ViewDef, 'columns'>, schema: CollectionSchema): (PropertyDef & { term?: string })[] =>
  view.columns.flatMap(id => schema.properties.find(p => p.id === id) ?? SYSTEM_FIELDS.find(f => f.id === id) ?? [])

/** What a row holds in a column of `columnsOf`. Times are in the browser's zone: not for the server. */
export function columnValue(r: Pick<Row, 'props' | 'createdAt' | 'updatedAt' | 'images'>, id: string): PropValue | undefined {
  switch (id) {
    case SYS_CREATED: return { start: formatTime(r.createdAt) }
    case SYS_UPDATED: return { start: formatTime(r.updatedAt) }
    case SYS_IMAGES: return r.images
    default: return r.props[id]
  }
}

/** The picture a gallery shows for a member, and where to crop it; no `url` when it has none. */
export function galleryCover(view: ViewDef, r: Pick<Row, 'props' | 'coverFile' | 'image' | 'imagePosition' | 'faces' | 'noPicture'>): { url: string | null, position: string } {
  const property = view.cover && listOf(r.props[view.cover])[0]
  const image = view.cover === COVER_FROM_BODY ? r.coverFile && `${UPLOAD}${r.coverFile}` : view.cover === COVER_FROM_PAGE ? r.image : property && `${UPLOAD}${property}`
  const file = image ? fileIdOf(image) : null
  if (file && r.noPicture?.includes(file)) return { url: null, position: cropPosition('card', null, null) }
  return { url: file ? fileUrl(file, 800) : image || null, position: cropPosition('card', view.cover === COVER_FROM_PAGE ? r.imagePosition : null, file ? r.faces?.[file] : null) }
}
