import { sql } from 'drizzle-orm'
import type { DB } from '../db'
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
