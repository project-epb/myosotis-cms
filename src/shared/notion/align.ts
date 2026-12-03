import type { CollectionSchema, Props, PropValue } from '../model'
import type { BundlePage } from './html'

/**
 * Point a bundle's collections at the collections that already exist (importCheck returns their schemas). The
 * HTML export has no Notion collection id, so its property ids differ from those of an earlier import by the
 * crawler: properties are matched by name and type, options by name, and the bundle is rewritten to use the
 * existing ids (schema, view columns, and the members' values). What does not match stays new and is added.
 */
export function alignBundle(pages: BundlePage[], existing: Record<string, CollectionSchema>): BundlePage[] {
  const maps = new Map<string, { props: Map<string, string>, options: Map<string, string> }>()
  for (const p of pages) {
    const have = existing[p.id]
    if (p.kind !== 'collection' || !p.schema || !have) continue
    const props = new Map<string, string>(), options = new Map<string, string>()
    for (const def of p.schema.properties) {
      const match = have.properties.find(x => x.id === def.id) ?? have.properties.find(x => x.name === def.name && x.type === def.type)
      if (!match) continue
      props.set(def.id, match.id)
      for (const o of def.options ?? []) {
        const mo = match.options?.find(x => x.id === o.id) ?? match.options?.find(x => x.name === o.name)
        if (mo) options.set(o.id, mo.id)
      }
    }
    maps.set(p.id, { props, options })
  }
  if (!maps.size) return pages
  const value = (v: PropValue, options: Map<string, string>): PropValue =>
    typeof v === 'string' ? options.get(v) ?? v : Array.isArray(v) ? v.map(x => options.get(x) ?? x) : v
  const props = (src: Props | undefined, m: { props: Map<string, string>, options: Map<string, string> }): Props | undefined =>
    src && Object.fromEntries(Object.entries(src).map(([k, v]) => [m.props.get(k) ?? k, m.props.has(k) ? value(v, m.options) : v]))
  return pages.map(p => {
    const own = maps.get(p.id)
    if (own) {
      return {
        ...p,
        schema: { properties: p.schema!.properties.map(d => ({ ...d, id: own.props.get(d.id) ?? d.id, ...(d.options ? { options: d.options.map(o => ({ ...o, id: own.options.get(o.id) ?? o.id })) } : {}) })) },
        views: p.views?.map(v => ({ ...v, columns: v.columns.map(c => own.props.get(c) ?? c) })),
      }
    }
    const parent = p.parentId ? maps.get(p.parentId) : undefined
    return parent ? { ...p, props: props(p.props, parent) } : p
  })
}
