// XMP mixes what a picture needs to work (gain maps, motion photos, depth, panoramas) with who took it, where and when.
// A new packet is written from the fields that are needed; everything else is left out, known or not.

const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#'
const APPLE = /^http:\/\/ns\.apple\.com\/(HDRGainMap|HDRToneMap|pixeldatainfo|depthData|depthBlurEffect|portraitEffectsMatte|portraitLightingEffect|semanticSegmentationMatte)\/1\.0\/$/
/** Google's Dynamic Depth, without EarthPose, Pose, VendorInfo and AppInfo. */
const DEPTH = /^http:\/\/ns\.google\.com\/photos\/dd\/1\.0\/(container|item|device|profile|camera|depthmap|image|imagingmodel|lightestimate|pointcloud|plane)\/$/
const PANORAMA = /^(ProjectionType|UsePanoramaViewer|Cropped.*|FullPano.*|Initial.*|LargestValid.*)$/
const MOTION = /^(MotionPhoto|MicroVideo)/

/** Whether a field is kept. */
function wanted(uri: string, local: string): boolean {
  switch (uri) {
    case 'http://ns.adobe.com/hdr-gain-map/1.0/':
    case 'http://ns.google.com/photos/1.0/container/':
    case 'http://ns.google.com/photos/1.0/container/item/': return true
    case 'http://ns.google.com/photos/1.0/camera/': return MOTION.test(local)
    case 'http://ns.google.com/photos/1.0/panorama/': return PANORAMA.test(local)
    default: return APPLE.test(uri) || (DEPTH.test(uri) && !/^(EarthP|VendorInfo|AppInfo|Pose)/.test(local))
  }
}

/** A name as written, with what its prefix stands for. */
interface Name { raw: string, uri: string, local: string }
/** Values stay escaped as they were, with the quotes they had. */
interface Attribute extends Name { value: string, quote: string }
interface Element extends Name { attributes: Attribute[], children: Element[], text: string }

/** The kept fields of a packet. */
export interface Xmp { fields: Element[], attributes: Attribute[], prefixes: Map<string, string> }

/** A minimal XML reader: elements, attributes, text and namespaces. Null when the tags do not match up. */
function parse(xml: string): { root: Element, prefixes: Map<string, string> } | null {
  const root: Element = { raw: '', uri: '', local: '', attributes: [], children: [], text: '' }
  const stack = [{ el: root, scope: new Map<string, string>([['rdf', RDF]]) }], prefixes = new Map<string, string>()
  const tag = /<(?:!--[\s\S]*?--|\?[\s\S]*?\?|(\/?)([\w.:-]+)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?))>/g
  let last = 0
  for (let m = tag.exec(xml); m; m = tag.exec(xml)) {
    const top = stack[stack.length - 1]
    top.el.text += xml.slice(last, m.index)
    last = tag.lastIndex
    if (!m[2]) continue
    if (m[1]) {
      if (stack.length < 2 || top.el.raw !== m[2]) return null
      stack.pop()
      continue
    }
    const pairs = [...m[3].matchAll(/([\w.:-]+)\s*=\s*(["'])([\s\S]*?)\2/g)], scope = new Map(top.scope)
    for (const [, name, , value] of pairs) if (name.startsWith('xmlns:')) scope.set(name.slice(6), value)
    const resolve = (raw: string): Name => {
      const [prefix, local] = raw.includes(':') ? raw.split(':', 2) : ['', raw], uri = scope.get(prefix) ?? ''
      if (uri) prefixes.set(uri, prefix)
      return { raw, uri, local }
    }
    const el: Element = { ...resolve(m[2]), children: [], text: '', attributes: pairs.filter(p => !p[1].startsWith('xmlns')).map(([, name, quote, value]) => ({ ...resolve(name), value, quote })) }
    top.el.children.push(el)
    if (!m[4]) stack.push({ el, scope })
  }
  return stack.length === 1 ? { root, prefixes } : null
}

/** A field with everything inside it that is kept too; RDF's own elements are its structure. */
const pick = (el: Element): Element => {
  const children = el.children.filter(c => c.uri === RDF || wanted(c.uri, c.local)).map(pick)
  return { ...el, children, text: el.children.length ? '' : el.text, attributes: el.attributes.filter(a => (a.uri === RDF && a.local !== 'about') || wanted(a.uri, a.local)) }
}

/** The fields worth keeping, null when there are none. */
export function readXmp(xml: string): Xmp | null {
  const doc = parse(xml)
  if (!doc) return null
  const find = (el: Element): Element[] => el.uri === RDF && el.local === 'Description' ? [el] : el.children.flatMap(find)
  const all = find(doc.root)
  const fields = all.flatMap(d => d.children).filter(c => wanted(c.uri, c.local)).map(pick)
  const attributes = all.flatMap(d => d.attributes).filter(a => wanted(a.uri, a.local))
  return fields.length || attributes.length ? { fields, attributes, prefixes: doc.prefixes } : null
}

export function writeXmp({ fields, attributes, prefixes }: Xmp): string {
  const used = new Set<string>()
  const name = (n: Name) => { used.add(n.uri); return n.raw }
  const attr = (a: Attribute) => ` ${name(a)}=${a.quote}${a.value}${a.quote}`
  const element = (el: Element): string => {
    const open = `<${name(el)}${el.attributes.map(attr).join('')}`, inside = el.children.map(element).join('') + el.text.trim()
    return inside ? `${open}>${inside}</${el.raw}>` : `${open}/>`
  }
  const own = attributes.map(attr).join(''), inside = fields.map(element).join('')
  used.delete(RDF)
  const names = [...used].map(uri => ` xmlns:${prefixes.get(uri)}="${uri}"`).join('')
  return `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="${RDF}"><rdf:Description rdf:about=""${names}${own}>${inside}</rdf:Description></rdf:RDF></x:xmpmeta>`
}

/** A field's value, which may be written as an attribute or as an element. */
interface Value { local: string, get: () => string, set: (v: string) => void }

/** For every element, and the packet itself, the plain values written directly in it from a namespace that passes. */
function values(xmp: Xmp, passes: (uri: string) => boolean): Value[][] {
  const of = (attributes: Attribute[], children: Element[]): Value[][] => [
    [
      ...attributes.filter(a => passes(a.uri)).map(a => ({ local: a.local, get: () => a.value, set: (v: string) => { a.value = v } })),
      ...children.filter(c => passes(c.uri) && !c.children.length).map(c => ({ local: c.local, get: () => c.text.trim(), set: (v: string) => { c.text = v } })),
    ],
    ...children.flatMap(c => of(c.attributes, c.children)),
  ]
  return of(xmp.attributes, xmp.fields).filter(v => v.length)
}

const ITEM = /^http:\/\/ns\.google\.com\/photos\/(1\.0\/container\/item|dd\/1\.0\/item)\/$/

/**
 * Updates where attached files are. `end` is where the picture ends in the original, `stop` where the file does; `moved`
 * has to know only the changes after the picture.
 */
export function moveAttachments(xmp: Xmp, end: number, stop: number, moved: (p: number) => number) {
  const items = values(xmp, uri => ITEM.test(uri)), field = (i: number, name: string) => items[i]?.find(v => v.local === name)
  const size = items.map((_, i) => i && Number(field(i, 'Length')?.get()) || 0), padding = Number(field(0, 'Padding')?.get()) || 0
  // Attachments follow the picture in order; the video is found from the end of the file, behind which Samsung adds more.
  const video = items.findIndex((_, i) => field(i, 'Semantic')?.get() === 'MotionPhoto')
  const sum = (from: number, to = size.length) => size.slice(from, to).reduce((a, n) => a + n, 0)
  const start = size.map((_, i) => video > 0 && i >= video ? stop - sum(i) : end + padding + sum(0, i))
  if (padding > 0 && end + padding <= stop) field(0, 'Padding')!.set(String(moved(end + padding) - moved(end)))
  size.forEach((n, i) => { if (n > 0 && start[i] >= end && start[i] + n <= stop) field(i, 'Length')!.set(String(moved(start[i] + n) - moved(start[i]))) })
  for (const v of values(xmp, uri => uri.endsWith('/photos/1.0/camera/')).flat()) {
    // Counted back from the end of the file.
    const back = v.local === 'MicroVideoOffset' ? Number(v.get()) : 0
    if (back > 0 && back <= stop - end) v.set(String(moved(stop) - moved(stop - back)))
  }
}
