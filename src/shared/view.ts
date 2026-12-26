import type { Props } from './model'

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
  /** The image that stands for the page: its cover, else that one. A `file:<id>` or an address. */
  image?: string | null
  /** That cover's position set by hand; null shows the upper part. */
  imagePosition?: number | null
}
