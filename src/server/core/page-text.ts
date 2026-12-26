import { sql } from 'drizzle-orm'
import type { DB } from '../db'
import { SYS, isImageRef } from '@/shared/model'
import { fillMarks, markedIds } from '@/shared/page-text'
import { VIEW, accessWhere, type Reader } from './access'

// Reading page_text (spec: 2026-12-26-page-text). Stored text never leaves the server as it is: its marks hold page ids.

/** Stored texts with their marks filled in for `r`: titles the reader may see, else 未知页面. One query for all of them. */
export async function fillTitles(db: DB, r: Reader, texts: string[]): Promise<string[]> {
  const ids = [...new Set(texts.flatMap(markedIds))]
  if (!ids.length) return texts
  const rows = await db.all<{ id: string, title: string }>(sql`
    select p.id as id, p.title as title from json_each(${JSON.stringify(ids)}) j cross join page p on p.id = j.value
    where p.deleted_at is null and ${accessWhere(r, VIEW, 'p', true)}`)
  const titles = new Map(rows.map(x => [x.id, x.title]))
  return texts.map(t => fillMarks(t, titles))
}

/** The image that stands for a page: its cover, else the first one in its body. A `file:<id>` or an address. */
export const pageImage = (cover: unknown, coverFile: string | null): string | null =>
  typeof cover === 'string' && isImageRef(cover) ? cover : coverFile && `file:${coverFile}`

/** What stands for a page where only a glimpse of it fits: its image (see pageImage), and its description, else its excerpt. */
export interface PageCard { image: string | null, text: string }

/** Cards of those of `ids` the reader may see; the others are left out. */
export async function pageCards(db: DB, r: Reader, ids: string[]): Promise<Record<string, PageCard>> {
  if (!ids.length) return {}
  const rows = await db.all<{ id: string, coverFile: string | null, cover: string | null, description: string | null, excerpt: string | null }>(sql`
    select p.id as id, p.cover_file as coverFile, c.value_text as cover, d.value_text as description, x.excerpt as excerpt
    from json_each(${JSON.stringify([...new Set(ids)])}) j cross join page p on p.id = j.value
      left join page_text x on x.page_id = p.id
      left join prop_value c on c.page_id = p.id and c.property_id = ${SYS.cover}
      left join prop_value d on d.page_id = p.id and d.property_id = ${SYS.description}
    where p.deleted_at is null and ${accessWhere(r, VIEW, 'p', true)}`)
  const excerpts = await fillTitles(db, r, rows.map(x => x.description ? '' : x.excerpt ?? ''))
  return Object.fromEntries(rows.map((x, i) => [x.id, { image: pageImage(x.cover, x.coverFile), text: x.description || excerpts[i] }]))
}
