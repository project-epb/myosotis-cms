import { parse, stringify } from 'yaml'
import { fileExt } from './file-ref'
import { rewriteIds, type GroupPage } from './copy'
import { SYS, contentModelOf, type CollectionSchema, type ContentModel, type PropertyDef, type Props, type PropValue, type ViewDef } from './model'

// A group of pages as a folder of files: what an export's zip holds, and how the repository keeps its own pages
// (spec: 2026-12-28-copy-pages, 导出).

export const MANIFEST = 'myosotis.json'
const FORMAT = 1

export interface GroupFile { id: string, name: string, mime: string }
interface Manifest { format: number, files: Record<string, { name: string, mime: string }> }

/** Longest first: `.md` ends all of them. */
const EXTENSIONS: [string, ContentModel | 'collection'][] = [['.collection.md', 'collection'], ['.slides.md', 'slides'], ['.canvas.md', 'canvas'], ['.md', 'markdown'], ['.tsx', 'tsx'], ['.css', 'css']]

/** Page settings by the names they have in a file. */
const SETTINGS: [string, string][] = [
  ['icon', SYS.icon], ['cover', SYS.cover], ['cover_position', SYS.coverPosition], ['description', SYS.description],
  ['style', SYS.style], ['style_scope', SYS.styleScope], ['canvas', SYS.canvas],
]

interface Head {
  id: string, title: string, sort?: string
  properties?: Record<string, unknown>
  schema?: PropertyDef[], views?: ViewDef[]
  [setting: string]: unknown
}

// ---- values by the names people see ----

const named = (def: PropertyDef) => def.type === 'select' || def.type === 'multi_select'
/** An option's name, or its id where the name says less: there is no such option, or several are called that. */
const optionOut = (def: PropertyDef, id: unknown) => {
  const o = def.options?.find(x => x.id === id)
  return o && def.options!.filter(x => x.name === o.name || x.id === o.name).length === 1 ? o.name : id
}
const optionIn = (def: PropertyDef, v: unknown) => (def.options?.find(o => o.id === v) ?? def.options?.find(o => o.name === v))?.id ?? v
const mapValue = (def: PropertyDef, v: unknown, f: (def: PropertyDef, v: unknown) => unknown) => !named(def) ? v : Array.isArray(v) ? v.map(x => f(def, x)) : f(def, v)

// ---- writing ----

function headText(head: Head, comment: boolean) {
  const yaml = stringify(head, { lineWidth: 0 })
  if (!comment) return `---\n${yaml}---\n\n`
  // The end of the comment inside a value would end it early. YAML reads `\/` in double quotes as `/`.
  return `/*---\n${yaml.includes('*/') ? stringify(head, { lineWidth: 0, defaultStringType: 'QUOTE_DOUBLE', defaultKeyType: 'QUOTE_DOUBLE' }).replaceAll('*/', '*\\/') : yaml}---*/\n\n`
}

const fileName = (title: string) => title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 80).trim() || '未命名'

/** The pages' paths and texts, and the manifest. `files` go under filePath. */
export function groupTexts(pages: GroupPage[], files: GroupFile[]): Map<string, string> {
  const out = new Map<string, string>(), byId = new Map(pages.map(p => [p.id, p]))
  const dirs = new Map<string | null, string>([[null, 'pages/']]), taken = new Set<string>()
  // Parents come before their children, so a page's folder is known when they are reached.
  for (const p of pages) {
    const model = p.kind === 'collection' ? 'collection' : contentModelOf(p.props)
    const parent = p.parentId ? byId.get(p.parentId) : undefined
    const dir = dirs.get(p.parentId) ?? 'pages/', base = fileName(p.title)
    let path = dir + base
    // Without case: some systems have one file for both.
    for (let i = 2; taken.has(path.toLowerCase()); i++) path = `${dir}${base} (${i})`
    taken.add(path.toLowerCase())
    dirs.set(p.id, `${path}/`)
    const values = (parent?.schema?.properties ?? []).filter(d => p.props[d.id] !== undefined).map(d => [d.name, mapValue(d, p.props[d.id], optionOut)])
    const head: Head = {
      id: p.id, title: p.title, ...(p.sortKey ? { sort: p.sortKey } : {}),
      ...Object.fromEntries(SETTINGS.filter(([, k]) => p.props[k] !== undefined && p.props[k] !== null).map(([name, k]) => [name, p.props[k]])),
      ...(values.length ? { properties: Object.fromEntries(values) } : {}),
      ...(p.kind === 'collection' ? { schema: p.schema?.properties ?? [], views: p.views ?? [] } : {}),
    }
    out.set(path + EXTENSIONS.find(([, m]) => m === model)![0], headText(head, model === 'tsx' || model === 'css') + p.main)
  }
  const manifest: Manifest = { format: FORMAT, files: Object.fromEntries(files.map(f => [f.id, { name: f.name, mime: f.mime }])) }
  out.set(MANIFEST, JSON.stringify(manifest, null, 2) + '\n')
  return out
}

export const filePath = (f: GroupFile) => { const ext = fileExt(f); return `files/${f.id}${ext && `.${ext}`}` }

// ---- reading ----

/** Splits a page file; the blank line after the head belongs to neither part. */
function split(text: string): { head: Head, main: string } {
  const m = /^\uFEFF?(?:---\r?\n([\s\S]*?\n)---|\/\*---\r?\n([\s\S]*?\n)---\*\/)[ \t]*(?:\r?\n|$)(?:\r?\n)?/.exec(text)
  if (!m) throw new Error('文件开头没有页面的设置')
  const head = parse(m[1] ?? m[2]) as Head | null
  if (!head || typeof head !== 'object' || typeof head.id !== 'string') throw new Error('页面的设置里没有 id')
  return { head, main: text.slice(m[0].length) }
}

export interface GroupBundle { pages: GroupPage[], files: (GroupFile & { path: string })[] }

/** The pages in a folder of files, parents first. Paths are relative to the folder's parent or anything above: the manifest marks where it starts. */
export function readGroup(all: ReadonlyMap<string, Uint8Array>): GroupBundle {
  const at = [...all.keys()].filter(p => p === MANIFEST || p.endsWith(`/${MANIFEST}`)).sort((a, b) => a.length - b.length)[0]
  if (at === undefined) throw new Error(`这不是 Myosotis 的导出：里面没有 ${MANIFEST}`)
  const root = at.slice(0, -MANIFEST.length), text = (path: string) => new TextDecoder().decode(all.get(path)!)
  const manifest = JSON.parse(text(at)) as Manifest
  if (manifest.format !== FORMAT) throw new Error('这个导出来自更新版本的 Myosotis，请先升级')

  const found: { path: string, depth: number, model: ContentModel | 'collection', head: Head, main: string }[] = []
  for (const full of all.keys()) {
    if (!full.startsWith(`${root}pages/`)) continue
    const rel = full.slice(root.length), ext = EXTENSIONS.find(([e]) => rel.endsWith(e))
    if (!ext) continue
    try {
      found.push({ path: rel.slice(0, -ext[0].length), depth: rel.split('/').length, model: ext[1], ...split(text(full)) })
    } catch (e) { throw new Error(`${rel}：${e instanceof Error ? e.message : String(e)}`) }
  }
  found.sort((a, b) => a.depth - b.depth || (a.path < b.path ? -1 : 1))
  const byPath = new Map(found.map(f => [f.path, f])), ids = new Set<string>()
  const pages = found.map(({ path, model, head, main }): GroupPage => {
    if (ids.has(head.id)) throw new Error(`${path}：id 和另一页重复`)
    ids.add(head.id)
    const above = path.slice(0, path.lastIndexOf('/')), parent = byPath.get(above)
    if (!parent && above !== 'pages') throw new Error(`${path}：没有找到上级页面「${above}」`)
    const props: Props = Object.fromEntries(SETTINGS.filter(([name]) => head[name] !== undefined).map(([name, k]) => [k, head[name] as PropValue]))
    if (model !== 'collection' && model !== 'markdown') props[SYS.contentModel] = model
    const defs = parent?.head.schema ?? []
    for (const [key, v] of Object.entries(head.properties ?? {})) {
      const def = defs.find(d => d.name === key) ?? defs.find(d => d.id === key)
      if (!def) throw new Error(`${path}：集合里没有属性「${key}」`)
      props[def.id] = mapValue(def, v, optionIn) as PropValue
    }
    return {
      id: head.id, parentId: parent?.head.id ?? null, kind: model === 'collection' ? 'collection' : 'page', title: String(head.title ?? ''), sortKey: typeof head.sort === 'string' ? head.sort : undefined, main, props,
      ...(model === 'collection' ? { schema: { properties: head.schema ?? [] } as CollectionSchema, views: head.views ?? [] } : {}),
    }
  })
  if (!pages.length) throw new Error('这个导出里没有页面')
  const files = Object.entries(manifest.files ?? {}).map(([id, f]) => ({ id, name: f.name, mime: f.mime, path: root + filePath({ id, ...f }) })).filter(f => all.has(f.path))
  return { pages, files }
}

/** The bundle as new pages: every page, view and file under a new id wherever it is written. `files` are the ids the uploaded files got. */
export function asNew(pages: GroupPage[], files: ReadonlyMap<string, string>, newId: () => string): GroupPage[] {
  const ids = new Map(files)
  for (const p of pages) { ids.set(p.id, newId()); for (const v of p.views ?? []) ids.set(v.id, newId()) }
  return pages.map(p => { const next = rewriteIds(p, ids); return { ...next, title: p.title, sortKey: p.sortKey, props: { ...next.props, [SYS.copiedFrom]: [p.id] } } })
}
