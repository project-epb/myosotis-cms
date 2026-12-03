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
  coverFile?: string | null
}
