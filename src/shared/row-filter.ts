import { ANY_OF_OPS, MAX_FILTER_VALUES, SYS, SYS_IMAGES, type CollectionSchema, type ViewFilter } from './model'
import { sortText } from './row-order'
import type { Row } from './view'

// Whether a member passes a view's filters, for a row the live hub pushed (client/liveRows.ts). The other half is
// filterSql in server/core/collections.ts, and this follows it case by case, oddities included: change both together.
// tests/live-rows.test.ts compares them.

const EMPTY_JSON = new Set(['null', '""', '[]', 'false'])
const LIST_TYPES = new Set(['multi_select', 'relation', 'files'])
/** SQLite's lower() knows ASCII only. */
const lower = (s: string) => s.replace(/[A-Z]+/g, x => x.toLowerCase())
/** What json_each and json_extract make of a JSON value: lists and objects stay JSON text, true and false are numbers. */
const sqlValue = (v: unknown): string | number | null => v === null || v === undefined ? null : typeof v === 'object' ? JSON.stringify(v) : typeof v === 'boolean' ? Number(v) : v as string | number

export function matchesFilters(row: Pick<Row, 'title' | 'images' | 'props'>, filters: ViewFilter[], schema: CollectionSchema): boolean {
  return filters.every(f => matches(row, f, schema) === true)
}

/** Null is SQL's: neither the condition nor its opposite holds. */
function matches(row: Pick<Row, 'title' | 'images' | 'props'>, f: ViewFilter, schema: CollectionSchema): boolean | null {
  if (Array.isArray(f.value) && f.op !== 'empty' && f.op !== 'not_empty') {
    // The server refuses to answer these.
    if (!ANY_OF_OPS.has(f.op) || f.value.length > MAX_FILTER_VALUES) return false
    if (!f.value.length) return true
  }
  const not = (x: boolean | null) => x === null ? null : !x
  const values: unknown[] = Array.isArray(f.value) ? f.value : [f.value]
  const wants = values.map(v => String(v ?? ''))
  const contains = (x: string) => wants.some(w => lower(x).includes(lower(w)))
  if (f.property === SYS.title) {
    switch (f.op) {
      case 'empty': return row.title === ''
      case 'not_empty': return row.title !== ''
      case 'is': return wants.includes(row.title)
      case 'is_not': return !wants.includes(row.title)
      case 'contains': return contains(row.title)
      default: return false
    }
  }
  const numbers = wants.filter(w => w !== '').map(Number).filter(Number.isFinite)
  if (f.property === SYS_IMAGES) {
    switch (f.op) {
      case 'is': return numbers.includes(row.images)
      case 'is_not': return !numbers.includes(row.images)
      case 'gt': return numbers.length > 0 && row.images > numbers[0]
      case 'lt': return numbers.length > 0 && row.images < numbers[0]
      case 'not_empty': return true
      default: return false
    }
  }
  const def = schema.properties.find(p => p.id === f.property), value = row.props[f.property] as unknown
  const empty = value === undefined || EMPTY_JSON.has(JSON.stringify(value))
  const text = (x: string | number | null) => x === null ? wants.includes('') : typeof x === 'string' && wants.includes(x)
  const is = (): boolean | null => {
    if (def && LIST_TYPES.has(def.type)) {
      if (value === undefined) return wants.includes('')
      const items = value !== null && typeof value === 'object' ? Object.values(value) : [value]
      return items.map(sqlValue).some(x => typeof x === 'string' && wants.includes(x))
    }
    if (def?.type === 'checkbox') {
      const states = new Set(values.map(x => x === true))
      return states.size > 1 || (value === true) === states.has(true)
    }
    if (def?.type === 'number') {
      if (wants.includes('') && empty) return true
      if (!numbers.length) return false
      // Without a row in prop_value the comparison is NULL.
      if (value === undefined) return null
      return typeof value === 'number' && numbers.includes(value)
    }
    if (def?.type === 'date') return text(value !== null && typeof value === 'object' ? sqlValue((value as { start?: unknown }).start) : null)
    return text(sqlValue(value))
  }
  const beyond = (test: (a: number, b: number) => boolean) => {
    const n = Number(f.value)
    return Number.isFinite(n) && f.value !== '' && f.value !== null && typeof value === 'number' && test(value, n)
  }
  switch (f.op) {
    case 'empty': return empty
    case 'not_empty': return !empty
    case 'is': return is()
    case 'is_not': return not(is())
    case 'contains': return contains(sortText(row.props[f.property], def).text ?? '')
    case 'gt': return beyond((a, b) => a > b)
    case 'lt': return beyond((a, b) => a < b)
  }
}
