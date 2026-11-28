import { sql } from 'drizzle-orm'
import type { DB } from '../db'
import * as t from '../db/schema'
import { createPage, materialize } from './pages'
import { uploadFile } from './files'
import type { CollectionSchema, Props, ViewDef } from '@/shared/model'

// Development-only bulk import (gated by DEV_IMPORT). The bundle is produced by scripts/import-notion.ts:
// ids are pre-assigned so relations and mentions can point forward; files use placeholder keys
// (`file:<key>` in bodies, `<key>` in files props) that are swapped for real file ids here.

export interface ImportBundle {
  reset?: boolean
  pages: {
    id: string
    parentId: string | null
    kind: 'page' | 'collection'
    title: string
    main: string
    props?: Props
    schema?: CollectionSchema
    views?: ViewDef[]
    createdAt?: number
  }[]
  files: { key: string, name: string, mime: string, base64: string }[]
}

export async function importBundle(db: DB, bucket: R2Bucket, userId: string, bundle: ImportBundle) {
  if (bundle.reset) {
    for (const table of [t.page, t.revision, t.slot, t.content, t.propValue, t.relation, t.pageLink, t.fileRef]) await db.delete(table)
    await db.run(sql`delete from page_fts`)
  }
  const keyToId = new Map<string, string>()
  for (const f of bundle.files) {
    const bin = Uint8Array.from(atob(f.base64), ch => ch.charCodeAt(0))
    const row = await uploadFile(db, bucket, bin.buffer, f.name, f.mime)
    keyToId.set(f.key, row.id)
  }
  const swapBody = (md: string) => md.replace(/file:(fk_[A-Za-z0-9]+)/g, (m, key) => keyToId.has(key) ? `file:${keyToId.get(key)}` : m)
  const swapProps = (props: Props = {}) => Object.fromEntries(Object.entries(props).map(([k, v]) =>
    [k, Array.isArray(v) ? v.map(x => keyToId.get(x) ?? x) : v]))

  for (const p of bundle.pages) {
    await createPage(db, {
      id: p.id, userId, parentId: p.parentId, kind: p.kind, title: p.title, createdAt: p.createdAt,
      main: swapBody(p.main), props: swapProps(p.props), schema: p.schema, views: p.views,
    })
  }
  // Members were materialized before every target existed; one more pass is cheap and keeps it simple.
  for (const p of bundle.pages) await materialize(db, p.id)
  return { pages: bundle.pages.length, files: bundle.files.length }
}
