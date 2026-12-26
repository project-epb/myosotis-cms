import { listOf, type CollectionSchema, type PropertyDef, type Props } from './model'
import { UPLOAD } from './file-ref'
import { mentionedIds, splitMentions } from './mentions'
import type { Node } from './markdown'

// `:prop[name]`: a property of the page being read, as inline Markdown (spec: 2026-12-25-page-properties).

/** A page's own property values, with the schema of the collection it is in. */
export interface PageProperties {
  schema: CollectionSchema | null
  props: Props
  /** Related pages the reader may see; the others are left out, as in the CMS `properties`. Absent: all of them (the admin). */
  readable?: Set<string>
}

const text = (value: string): Node => ({ type: 'text', value })
const mention = (id: string, label = ''): Node => ({ type: 'textDirective', name: 'page', attributes: { id }, children: label ? [text(label)] : [] })
/** Plain text, its line breaks kept. */
export const textLines = (value: string): Node[] => value.split(/\r?\n/).flatMap((l, i) => i ? [{ type: 'break' }, text(l)] : [text(l)])

function values(def: PropertyDef, v: unknown, readable?: Set<string>): Node[][] {
  if (v === undefined || v === null || v === '') return []
  switch (def.type) {
    case 'checkbox': return v === true ? [[text('✓')]] : []
    case 'select': case 'multi_select':
      return listOf(v).flatMap(id => { const o = def.options?.find(x => x.id === id); return o ? [[text(o.name)]] : [] })
    case 'relation': return listOf(v).filter(id => !readable || readable.has(id)).map(id => [mention(id)])
    case 'files': return listOf(v).map(id => [{ type: 'image', url: `${UPLOAD}${id}`, alt: '' }])
    case 'url': return [[{ type: 'link', url: String(v), children: [text(String(v))] }]]
    case 'date': {
      const d = v as { start?: string, end?: string } | string
      return [[text(typeof d === 'string' ? d : d.end ? `${d.start} → ${d.end}` : d.start ?? '')]]
    }
    case 'text': return [splitMentions(String(v)).flatMap(s => 'text' in s ? textLines(s.text) : [mention(s.id, s.label)])]
    default: return [[text(String(v))]]
  }
}

/** Property `name` as inline nodes: empty when it has no value, null when the page has no such property. */
export function propertyNodes({ schema, props, readable }: PageProperties, name: string): Node[] | null {
  const def = schema?.properties.find(p => p.name === name && !p.internal)
  if (!def) return null
  return values(def, props[def.id], readable).flatMap((nodes, i) => i ? [text('、'), ...nodes] : nodes)
}

/** Pages the values show by title. */
export const propertyPageIds = ({ schema, props }: PageProperties) => (schema?.properties ?? []).flatMap(p =>
  p.type === 'relation' ? listOf(props[p.id]) : p.type === 'text' && typeof props[p.id] === 'string' ? mentionedIds(props[p.id] as string) : [])
