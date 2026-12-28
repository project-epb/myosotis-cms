import { SYS, SYS_CREATED, SYS_IMAGES, SYS_UPDATED, type CollectionSchema, type PropertyDef, type PropValue, type ViewSort } from './model'
import type { Row } from './view'

// The order of a collection's members. SQL sorts them (server/core/collections.ts queryRows); an open collection page
// places a row the live hub pushed without asking (client/liveRows.ts). Both have to agree, or a row lands where a
// reload would not show it: change one with the other. tests/live-rows.test.ts compares them.

/** What prop_value holds of a value for sorting and matching (value_text, value_num). */
export function sortText(value: PropValue | undefined, def: Pick<PropertyDef, 'type' | 'options'> | undefined): { text: string | null, num: number | null } {
  if (value === null || value === undefined) return { text: null, num: null }
  if (typeof value === 'number') return { text: null, num: value }
  if (typeof value === 'boolean') return { text: null, num: value ? 1 : 0 }
  if (typeof value === 'string') {
    if (def?.type === 'select') return { text: def.options?.find(o => o.id === value)?.name ?? null, num: null }
    return { text: value, num: null }
  }
  if (Array.isArray(value)) {
    if (def?.type === 'multi_select') return { text: value.map(v => def.options?.find(o => o.id === v)?.name ?? '').join(','), num: null }
    return { text: null, num: value.length }
  }
  if (typeof value === 'object' && 'start' in value) return { text: value.start, num: null }
  return { text: null, num: null }
}

/** As SQLite compares text: by code point. `<` compares UTF-16 units, which puts emoji before U+E000–U+FFFF. */
export function compareText(a: string, b: string): number {
  for (let i = 0; i < a.length && i < b.length; i++) {
    const x = a.charCodeAt(i), y = b.charCodeAt(i)
    if (x === y) continue
    // Of a surrogate and another unit, the surrogate stands for the higher code point; of two, the units decide.
    const sx = x >= 0xd800 && x < 0xe000, sy = y >= 0xd800 && y < 0xe000
    return sx === sy ? x - y : sx ? 1 : -1
  }
  return a.length - b.length
}

type Sortable = Pick<Row, 'title' | 'createdAt' | 'updatedAt' | 'images' | 'props' | 'sortKey'>
const FIELDS: Record<string, (r: Sortable) => string | number> = {
  [SYS.title]: r => r.title, [SYS_CREATED]: r => r.createdAt, [SYS_UPDATED]: r => r.updatedAt, [SYS_IMAGES]: r => r.images,
}
const compareValues = (a: string | number, b: string | number) => typeof a === 'string' ? compareText(a, b as string) : a - (b as number)

/** Compares members as queryRows orders them: each sort's number, then its text, no value last either way; ties by sortKey. */
export function rowOrder(schema: CollectionSchema, sorts: ViewSort[]) {
  const defs = new Map(schema.properties.map(p => [p.id, p]))
  const terms = sorts.flatMap(({ property, direction }) => {
    const sign = direction === 'desc' ? -1 : 1, own = FIELDS[property], def = defs.get(property)
    return (own ? [own] : (['num', 'text'] as const).map(part => (r: Sortable) => sortText(r.props[property], def)[part])).map(value => ({ value, sign }))
  })
  return (a: Sortable, b: Sortable): number => {
    for (const { value, sign } of terms) {
      const x = value(a), y = value(b)
      if (x === y) continue
      if (x === null) return 1
      if (y === null) return -1
      const by = compareValues(x, y)
      if (by) return by * sign
    }
    return compareText(a.sortKey ?? '', b.sortKey ?? '')
  }
}

/** Whether `schema` has every option the row names in these properties: a new option may reach the page after the row using it. */
export function knownOptions(schema: CollectionSchema, properties: string[], row: Pick<Row, 'props'>): boolean {
  return properties.every(property => {
    const def = schema.properties.find(p => p.id === property)
    if (def?.type !== 'select' && def?.type !== 'multi_select') return true
    const value = row.props[property], ids = Array.isArray(value) ? value : value ? [value] : []
    return ids.every(id => def.options?.some(o => o.id === id))
  })
}
