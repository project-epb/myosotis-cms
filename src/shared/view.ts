import { SYS, type CollectionSchema, type PropertyDef, type Props, type PropValue, type ViewDef, type ViewFilter } from './model'
import type { Visibility } from './model'

// View evaluation shared by the server (CMS, embeds) and the client (live preview of unsaved view edits).

export interface Row {
  id: string
  title: string
  slug: string | null
  published: boolean
  visibility: Visibility
  createdAt: number
  updatedAt: number
  props: Props
  coverFile?: string | null
}

function isEmpty(v: PropValue | undefined) {
  return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0) || v === false
}

function comparable(row: Row, prop: string, def: PropertyDef | undefined): string | number | null {
  if (prop === SYS.title) return row.title
  if (prop === 'sys.created') return row.createdAt
  if (prop === 'sys.updated') return row.updatedAt
  const v = row.props[prop]
  if (v === undefined || v === null) return null
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  if (typeof v === 'string') return def?.type === 'select' ? (def.options?.find(o => o.id === v)?.name ?? '') : v
  if (Array.isArray(v)) return v.length
  if (typeof v === 'object' && 'start' in v) return v.start
  return null
}

function matches(row: Row, f: ViewFilter, def: PropertyDef | undefined): boolean {
  const v = f.property === SYS.title ? row.title : row.props[f.property]
  switch (f.op) {
    case 'empty': return isEmpty(v)
    case 'not_empty': return !isEmpty(v)
    case 'is':
      if (Array.isArray(v)) return v.includes(f.value as string)
      if (def?.type === 'checkbox') return (v === true) === (f.value === true)
      return v === f.value || String(v ?? '') === String(f.value ?? '')
    case 'is_not':
      if (Array.isArray(v)) return !v.includes(f.value as string)
      return String(v ?? '') !== String(f.value ?? '')
    case 'contains': return String(Array.isArray(v) ? v.join(' ') : (v ?? '')).toLowerCase().includes(String(f.value ?? '').toLowerCase())
    case 'gt': return typeof v === 'number' && v > Number(f.value)
    case 'lt': return typeof v === 'number' && v < Number(f.value)
  }
}

export function applyView(rows: Row[], schema: CollectionSchema, view: ViewDef | undefined): Row[] {
  if (!view) return rows
  const defs = new Map(schema.properties.map(p => [p.id, p]))
  let out = rows.filter(r => view.filters.every(f => matches(r, f, defs.get(f.property))))
  if (view.sorts.length) {
    out = [...out].sort((a, b) => {
      for (const s of view.sorts) {
        const av = comparable(a, s.property, defs.get(s.property))
        const bv = comparable(b, s.property, defs.get(s.property))
        if (av === bv) continue
        if (av === null) return 1
        if (bv === null) return -1
        const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv), 'zh-CN')
        if (cmp) return s.direction === 'asc' ? cmp : -cmp
      }
      return 0
    })
  }
  return out
}

