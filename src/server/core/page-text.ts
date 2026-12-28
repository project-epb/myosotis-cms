import { sql } from 'drizzle-orm'
import type { DB } from '../db'
import { SYS, isImageRef, listOf, ownCoverPosition, type CollectionSchema, type Face, type Props } from '@/shared/model'
import { UPLOAD, fileIdOf } from '@/shared/file-ref'
import { fillMarks, markedIds } from '@/shared/page-text'
import type { Row } from '@/shared/view'
import { VIEW, accessWhere, type Reader } from './access'

// Reading page_text (spec: 2026-12-26-page-text). Stored text never leaves the server as it is: its marks hold page ids.

/** Stored texts with their marks filled in for `r`: titles the reader may see, else 未知页面. One query for all of them. */
export const fillTitles = async (db: DB, r: Reader, texts: string[]) => (await fillNames(db, r, texts)).map(t => t.text)
/** The same, with the ids of the pages whose titles were filled in. */
async function fillNames(db: DB, r: Reader, texts: string[]): Promise<{ text: string, names: string[] }[]> {
  const ids = [...new Set(texts.flatMap(markedIds))]
  if (!ids.length) return texts.map(text => ({ text, names: [] }))
  const rows = await db.all<{ id: string, title: string }>(sql`
    select p.id as id, p.title as title from json_each(${JSON.stringify(ids)}) j cross join page p on p.id = j.value
    where p.deleted_at is null and ${accessWhere(r, VIEW, 'p', true)}`)
  const titles = new Map(rows.map(x => [x.id, x.title]))
  return texts.map(t => ({ text: fillMarks(t, titles), names: [...new Set(markedIds(t))].filter(id => titles.has(id)) }))
}

export interface PageImage {
  /** A `upload:<id>` or an address. */
  image: string | null
  /** A cover's position set by hand (SYS.coverPosition), else null. */
  imagePosition: number | null
}
/** The image that stands for a page: its cover, else its `coverFile`. */
export const pageImage = (props: Props | undefined, coverFile: string | null): PageImage => {
  const cover = props?.[SYS.cover]
  return typeof cover === 'string' && isImageRef(cover) ? { image: cover, imagePosition: ownCoverPosition(props) }
    : { image: coverFile && `${UPLOAD}${coverFile}`, imagePosition: null }
}

const fileOf = (image: string | null | undefined) => image ? fileIdOf(image) : null
/**
 * Of files: the faces in those known to have one, and which cannot be shown as a picture: a video without a cover, a document.
 */
async function picturesIn(db: DB, ids: (string | null | undefined)[]): Promise<{ faces: Record<string, Face>, not: Set<string> }> {
  const known = [...new Set(ids.filter(id => !!id))]
  const rows = !known.length ? [] : await db.all<{ id: string, face: string | null, shows: number }>(sql`
    select f.id as id, nullif(f.face, '[]') as face, f.mime like 'image/%' or coalesce(f.poster, 0) as shows
    from json_each(${JSON.stringify(known)}) j cross join file f on f.id = j.value`)
  return { faces: Object.fromEntries(rows.flatMap(x => x.face ? [[x.id, JSON.parse(x.face)]] : [])), not: new Set(rows.flatMap(x => x.shows ? [] : [x.id])) }
}
/** Collection members with what is known of the pictures a gallery may show for them (see Row.faces and Row.noPicture). */
export async function withPictures(db: DB, rows: Row[], schema: CollectionSchema): Promise<Row[]> {
  const files = schema.properties.filter(p => p.type === 'files')
  const picturesOf = (r: Row) => [fileOf(r.image), r.coverFile, ...files.map(p => listOf(r.props[p.id])[0])].filter(id => !!id) as string[]
  const { faces, not } = await picturesIn(db, rows.flatMap(picturesOf))
  return rows.map(r => {
    const own = picturesOf(r), faced = own.filter(id => faces[id]), noPicture = own.filter(id => not.has(id))
    return { ...r, ...(faced.length ? { faces: Object.fromEntries(faced.map(id => [id, faces[id]])) } : {}), ...(noPicture.length ? { noPicture } : {}) }
  })
}

/** What stands for a page where only a glimpse of it fits: its image (see pageImage), and its description, else its excerpt. */
export interface PageCard extends PageImage {
  /** The face in the image, when it is a file known to have one. */
  face?: Face
  text: string
  /** Pages whose titles are in the text: a change to one makes the card out of date (client/pageCards.ts). */
  names?: string[]
}

/** Cards of those of `ids` the reader may see; the others are left out. */
export async function pageCards(db: DB, r: Reader, ids: string[]): Promise<Record<string, PageCard>> {
  if (!ids.length) return {}
  const rows = await db.all<{ id: string, coverFile: string | null, cover: string | null, position: number | null, description: string | null, excerpt: string | null }>(sql`
    select p.id as id, p.cover_file as coverFile, c.value_text as cover, o.value_num as position, d.value_text as description, x.excerpt as excerpt
    from json_each(${JSON.stringify([...new Set(ids)])}) j cross join page p on p.id = j.value
      left join page_text x on x.page_id = p.id
      left join prop_value c on c.page_id = p.id and c.property_id = ${SYS.cover}
      left join prop_value o on o.page_id = p.id and o.property_id = ${SYS.coverPosition}
      left join prop_value d on d.page_id = p.id and d.property_id = ${SYS.description}
    where p.deleted_at is null and ${accessWhere(r, VIEW, 'p', true)}`)
  const images = rows.map(x => pageImage({ [SYS.cover]: x.cover, [SYS.coverPosition]: x.position }, x.coverFile))
  const [excerpts, { faces }] = await Promise.all([fillNames(db, r, rows.map(x => x.description ? '' : x.excerpt ?? '')), picturesIn(db, images.map(i => fileOf(i.image)))])
  return Object.fromEntries(rows.map((x, i) => [x.id, { ...images[i], face: faces[fileOf(images[i].image) ?? ''], text: x.description || excerpts[i].text, ...(excerpts[i].names.length ? { names: excerpts[i].names } : {}) }]))
}
