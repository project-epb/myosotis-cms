import type { CollectionSchema, Props, ViewDef } from './model'

// Copies of a page and everything below it, inside an instance (server/core/copy.ts) or through a zip
// (spec: 2026-12-28-copy-pages).

/** One page of a group, as it is copied, exported and imported. */
export interface GroupPage {
  id: string
  /** null: the group's root. */
  parentId: string | null
  kind: 'page' | 'collection'
  title: string
  sortKey?: string
  main: string
  props: Props
  schema?: CollectionSchema
  views?: ViewDef[]
}

// Ids of views made in the browser look like `v_1a2b3c`; every other id is a ULID. An id in the address of a page on
// the public site stays: the workspace named in front of it does not have the copy.
const ID = /(?<![0-9A-Za-z])(?<!\/s\/[^/\s]+\/)(?:[0-9A-HJKMNP-TV-Z]{26}|(?<!_)v_[0-9a-z]+)(?![0-9A-Za-z])/g

/**
 * `value` with every id in `ids` replaced wherever it is written, in strings at any depth. By the id alone, whatever is
 * around it: there are many ways to write a reference, and an id is never anything else. Never on serialized JSON: in
 * "\n01…" the letter of the escape would hide the id.
 */
export function rewriteIds<T>(value: T, ids: ReadonlyMap<string, string>): T {
  const walk = (v: unknown): unknown =>
    typeof v === 'string' ? v.replace(ID, m => ids.get(m) ?? m)
    : Array.isArray(v) ? v.map(walk)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
    : v
  return walk(value) as T
}

/** Views embedded in a body or placed on a canvas. */
export const viewIdsIn = (body: string) => [...new Set([...body.matchAll(/(?:::view\{[^}\n]*#|"view:)([\w-]+)/g)].map(m => m[1]))]

/** What the admin is told before copying or exporting. */
export interface CopyPlan {
  root: { id: string, title: string, kind: 'page' | 'collection', workspaceId: string, parentId: string | null }
  /** The reader belongs to the page's workspace, and gets all of it. */
  own: boolean
  pages: string[]
  /** Subpages left out, each with everything below it. */
  skipped: number
  /** Pages the group refers to and does not hold; title null for one the reader may not see. */
  outside: { id: string, title: string | null }[]
  components: number
}

/** Pages per request while copying. */
export const COPY_BATCH = 20
