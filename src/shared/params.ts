import { parser as jsParser } from '@lezer/javascript'
import type { SyntaxNode } from '@lezer/common'
import { parseMd, type Node } from './markdown'

// The parameters a page takes when included (spec: page components, 11), read from the page itself: a Markdown
// template's `:param` directives, a TSX page's `interface Props`. Like MediaWiki's TemplateData, without writing one.

export interface Param {
  name: string
  /** A missing value is fine: a Markdown param, or a TSX property marked `?`. */
  optional: boolean
  default?: string
  /** A TSX string literal union (`'a' | 'b'`). */
  options?: string[]
  /** The TSX property's type as written, when it is not a literal union. */
  type?: string
  /** The comment before a TSX property, without its `@default` and `@role`. */
  description?: string
  /** The input the form uses: `textarea` for several lines; others are ignored. JSDoc `@role`, or `role` on a `:param`. */
  role?: string
}

export interface Params {
  params: Param[]
  /** Takes content (`:::include`, `:include[…]`): a Markdown `::slot` or `:::slot`, a TSX `children` property. */
  children: boolean
}

function walk(node: Node, visit: (n: Node) => void) {
  visit(node)
  if (node.type === 'code' || node.type === 'inlineCode') return
  for (const c of node.children ?? []) walk(c, visit)
}

/**
 * Every `:param[name]` of a Markdown body, in order of first use. Hints for the include form may ride on any use
 * (`default`, `type="number"`, `role="textarea"`, `options="a|b"`, `description`); the first use giving one wins. Rendering ignores
 * all but `default`.
 */
export function markdownParams(body: string): Params {
  const params = new Map<string, Param>()
  let children = false
  walk(parseMd(body), n => {
    if ((n.type === 'leafDirective' || n.type === 'containerDirective') && n.name === 'slot') children = true
    if (n.type !== 'textDirective' || n.name !== 'param') return
    const name = (n.children ?? []).map(c => typeof c.value === 'string' ? c.value : '').join('').trim()
    if (!name) return
    const a = (n.attributes ?? {}) as Record<string, string | null | undefined>
    const p = params.get(name) ?? { name, optional: true }
    params.set(name, p)
    if (p.default === undefined && typeof a.default === 'string') p.default = a.default
    if (p.type === undefined && a.type) p.type = a.type
    if (p.role === undefined && a.role) p.role = a.role
    if (p.options === undefined && a.options) p.options = a.options.split('|').map(o => o.trim()).filter(Boolean)
    if (p.description === undefined && a.description) p.description = a.description
  })
  return { params: [...params.values()], children }
}

const tsParser = jsParser.configure({ dialect: 'ts jsx' })

/** A comment's text, and its JSDoc `@default` (quotes around a string are dropped) and `@role` lines. */
function readComment(raw: string): Pick<Param, 'description' | 'default' | 'role'> {
  const lines = raw.startsWith('//') ? [raw.slice(2).trim()]
    : raw.replace(/^\/\*\*?|\*\/$/g, '').split('\n').map(l => l.replace(/^\s*\*\s?/, '').trim()).filter(Boolean)
  const TAG = /^@(default|role)(?:\s+|$)/
  const tag = (name: string) => lines.find(l => TAG.exec(l)?.[1] === name)?.replace(TAG, '').trim()
  const value = tag('default')?.replace(/^(['"`])(.*)\1$/, '$2'), role = tag('role')
  const description = lines.filter(l => !TAG.test(l)).join(' ')
  return { ...(description ? { description } : {}), ...(value ? { default: value } : {}), ...(role ? { role } : {}) }
}

/** The object type of `interface Props { … }` or `type Props = { … }`. */
function propsType(top: SyntaxNode, src: string): SyntaxNode | null {
  for (let n = top.firstChild; n; n = n.nextSibling) {
    const decl = n.name === 'ExportDeclaration' ? n.getChild('InterfaceDeclaration') ?? n.getChild('TypeAliasDeclaration') : n
    if (!decl || (decl.name !== 'InterfaceDeclaration' && decl.name !== 'TypeAliasDeclaration')) continue
    const name = decl.getChild('TypeDefinition')
    if (!name || src.slice(name.from, name.to) !== 'Props') continue
    return decl.getChild('ObjectType')
  }
  return null
}

/** The properties of a TSX source's `Props` type; null when it declares none. */
export function tsxParams(source: string): Params | null {
  const obj = propsType(tsParser.parse(source).topNode, source)
  if (!obj) return null
  const params: Param[] = []
  let children = false
  let comment: ReturnType<typeof readComment> | undefined
  for (let n = obj.firstChild; n; n = n.nextSibling) {
    if (n.name === 'BlockComment' || n.name === 'LineComment') { comment = readComment(source.slice(n.from, n.to)); continue }
    if (n.name !== 'PropertyType') { if (n.name !== '{' && n.name !== '}' && n.name !== ';' && n.name !== ',') comment = undefined; continue }
    const key = n.getChild('PropertyDefinition')
    const name = key ? source.slice(key.from, key.to).replace(/^['"]|['"]$/g, '') : ''
    const annotation = n.getChild('TypeAnnotation')
    const type = annotation?.lastChild
    const hints = comment
    comment = undefined
    if (!name) continue
    if (name === 'children') { children = true; continue }
    const p: Param = { name, optional: !!n.getChild('Optional'), ...hints }
    if (type) {
      // A union of string literals is a choice; anything else keeps its written type as a hint.
      const members: SyntaxNode[] = []
      if (type.name === 'UnionType') { for (let m = type.firstChild; m; m = m.nextSibling) if (m.name !== 'LogicOp') members.push(m) }
      else members.push(type)
      const strings = members.map(m => m.name === 'LiteralType' ? m.getChild('String') : null)
      if (strings.every(Boolean)) p.options = strings.map(s => source.slice(s!.from + 1, s!.to - 1))
      else p.type = source.slice(type.from, type.to)
    }
    params.push(p)
  }
  return { params, children }
}
