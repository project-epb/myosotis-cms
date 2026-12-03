import { OPTION_COLORS, type DateValue, type PropertyDef, type PropType, type PropValue, type SelectOption } from './model'

// Changing a property's type converts the values members already hold (docs/specs/2026-12-03-property-menu.md).
// Pure: the server runs it over the members; the rules here are the product's, keep them in step with the spec.

const TRUE_WORDS = new Set(['是', 'true', 'yes', '1', '✓'])
const MULTI_SPLIT = /\s*[,，、]\s*/

const isEmpty = (v: PropValue | undefined) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)

/** A value as text, or null when it has no text form (files, an unchecked box). `titles`: relation targets. */
function asText(v: PropValue, from: PropertyDef, titles: Map<string, string>): string | null {
  switch (from.type) {
    case 'number': return String(v)
    case 'checkbox': return v === true ? '是' : null
    case 'select': return from.options?.find(o => o.id === v)?.name ?? null
    case 'multi_select': return (v as string[]).map(id => from.options?.find(o => o.id === id)?.name).filter(Boolean).join(', ') || null
    case 'date': { const d = v as DateValue; return d.end ? `${d.start} → ${d.end}` : d.start }
    case 'relation': return (v as string[]).map(id => titles.get(id) ?? '').filter(Boolean).join(', ') || null
    case 'files': return null
    default: return typeof v === 'string' ? v : null
  }
}

/** Names a text value turns into for a select property. */
function namesOf(text: string, to: PropType): string[] {
  const t = text.trim()
  if (!t) return []
  return to === 'multi_select' ? t.split(MULTI_SPLIT).filter(Boolean) : [t]
}

/** The new definition: type changed, options carried or built from the values, settings of the old type dropped. */
export function convertedDef(from: PropertyDef, to: PropType, values: PropValue[]): PropertyDef {
  const { options: _o, target: _t, multiple: _m, ...rest } = from
  const def: PropertyDef = { ...rest, type: to }
  if (to !== 'select' && to !== 'multi_select') return def
  if (from.type === 'select' || from.type === 'multi_select') return { ...def, options: from.options ?? [] }
  const options: SelectOption[] = []
  if (from.type === 'text' || from.type === 'url') {
    for (const v of values) {
      if (typeof v !== 'string') continue
      for (const name of namesOf(v, to)) {
        if (!options.some(o => o.name === name)) options.push({ id: `o_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`, name, color: OPTION_COLORS[options.length % OPTION_COLORS.length] })
      }
    }
  }
  return { ...def, options }
}

/** One member's value under the new definition; null clears it. `to` must come from convertedDef. */
export function convertValue(v: PropValue | undefined, from: PropertyDef, to: PropertyDef, titles: Map<string, string> = new Map()): PropValue | null {
  if (isEmpty(v)) return null
  const value = v as PropValue
  if (from.type === to.type) return value
  const textual = from.type === 'text' || from.type === 'url'
  switch (to.type) {
    case 'text': return asText(value, from, titles)
    case 'number': {
      if (!textual) return null
      const s = String(value).trim()
      const n = s ? Number(s) : NaN
      return Number.isFinite(n) ? n : null
    }
    case 'select': case 'multi_select': {
      let ids: string[]
      if (from.type === 'select') ids = [value as string]
      else if (from.type === 'multi_select') ids = value as string[]
      else if (textual) ids = namesOf(String(value), to.type).map(n => to.options?.find(o => o.name === n)?.id).filter((x): x is string => !!x)
      else return null
      if (!ids.length) return null
      return to.type === 'select' ? ids[0] : ids
    }
    case 'checkbox':
      if (textual) return TRUE_WORDS.has(String(value).trim().toLowerCase()) ? true : null
      if (from.type === 'number') return value !== 0 ? true : null
      return null
    case 'date': {
      if (!textual) return null
      const m = /^\d{4}-\d{2}-\d{2}/.exec(String(value).trim())
      return m ? { start: m[0] } : null
    }
    case 'url': return textual ? value : null
    default: return null
  }
}
