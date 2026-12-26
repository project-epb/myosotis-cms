import postcss, { type AtRule, type ChildNode } from 'postcss'
import { UPLOAD, dropExt } from './file-ref'

// Style pages (spec: 2026-12-24-css-pages). An author's CSS is confined with the browser's own @scope: a selector
// in it can never match outside the scope, whatever it combines (`&`, `:has()`, siblings). Prefixing cannot promise that.
// Layers put it above the app's own styles (layer `myo`) whatever the selectors' weights.

export type CssTarget =
  /**
   * The bodies that include style page `page`: their containers list it in `data-myo-css`. `unlayered` is for other
   * sites, whose own styles are rarely in a layer and would beat every layered one.
   */
  | { page: string, unlayered?: boolean }
  /** The workspace's global CSS in the admin: every rendered body. */
  | 'bodies'
  /** The workspace's global CSS on its public site: the whole document, unconfined. */
  | 'document'
  /**
   * The `n`th of the styles set on page `tree` or its ancestors, later ones winning whatever their selectors' weights:
   * confined to that page's body, or to nothing on its public page (`document`).
   */
  | { tree: string, n: number, document?: boolean }

export type CompiledCss = { css: string } | { error: string, line: number }

/** Allowed at the top level only, or meaningless inside @scope: these go in front of it. */
const HOISTED = new Set(['keyframes', '-webkit-keyframes', 'font-face', 'property', 'counter-style', 'font-feature-values', 'font-palette-values'])
/** Loads another sheet, or belongs at the start of one. */
const DROPPED = new Set(['import', 'charset', 'namespace'])
const POSITIONS = /^(static|relative|absolute|sticky|-webkit-sticky|initial|inherit|unset|revert|revert-layer)$/i

const PROBLEM: Record<string, string> = {
  'Unclosed block': '有一个 { 没有闭合', 'Unexpected }': '多了一个 }', 'Unclosed comment': '注释没有闭合', 'Unclosed string': '引号没有闭合',
  'Unknown word': '看不懂这里的写法', 'Unclosed bracket': '括号没有闭合', 'Double colon': '多了一个冒号', 'At-rule without name': '@ 后面缺少名称',
}

/**
 * Whether a browser reads `css` as closed: every bracket it opens it closes, and nothing more. postcss is laxer
 * (it lets a string run over a line break, where a browser ends it), and a `}` only the browser sees would close
 * the wrapper and let the rest out of its scope. Follows the CSS Syntax tokenizer.
 */
function unclosed(css: string): { error: string, line: number } | null {
  const at = (i: number, error: string) => ({ error, line: css.slice(0, i).split(/\r\n|[\n\r\f]/).length })
  const open: { close: string, i: number }[] = []
  const name = /(?:[-\w\u0080-\uffff]|\\[^\n\r\f])+/y
  for (let i = 0; i < css.length;) {
    const c = css[i]
    if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      if (end < 0) return at(i, PROBLEM['Unclosed comment'])
      i = end + 2
    } else if (c === '"' || c === "'") {
      let j = i + 1
      for (; css[j] !== c; j++) {
        if (j >= css.length || /[\n\r\f]/.test(css[j])) return at(i, PROBLEM['Unclosed string'])
        if (css[j] === '\\') j += css[j + 1] === '\r' && css[j + 2] === '\n' ? 2 : 1
      }
      i = j + 1
    } else if ((name.lastIndex = i, name.test(css))) {
      const word = css.slice(i, name.lastIndex)
      i = name.lastIndex
      if (css[i] !== '(') continue
      if (word.includes('\\')) return at(i, '函数名里不能有反斜杠')
      // url( without quotes is one token up to its ), brackets and all.
      if (word.toLowerCase() !== 'url' || /^\(\s*["']/.test(css.slice(i, i + 200))) continue
      const url = /\(\s*(?:[^\s"'()\\]|\\[^\n\r\f])*\s*\)/y
      url.lastIndex = i
      if (!url.test(css)) return at(i, 'url( ) 里的地址要用引号包起来')
      i = url.lastIndex
    } else {
      if (c === '{' || c === '(' || c === '[') open.push({ close: { '{': '}', '(': ')', '[': ']' }[c], i })
      else if ((c === '}' || c === ')' || c === ']') && open.pop()?.close !== c) return at(i, `多了一个 ${c}`)
      i++
    }
  }
  return open.length ? at(open[open.length - 1].i, `有一个 ${css[open[open.length - 1].i]} 没有闭合`) : null
}

/** `url(upload:<id>.woff2)`, in quotes or not, or a string, which is passed over: what it says is text. */
const FILE_URL_RE = new RegExp(String.raw`url\(\s*(["']?)${UPLOAD}([0-9A-HJKMNP-TV-Z]{26}[^\s"'()\\]*)\1\s*\)|"(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*'`, 'gi')

/**
 * Compile a style page for `target`. A sheet that does not parse is refused whole: half of it could mean anything.
 * `origin` goes before the addresses of files: needed wherever the sheet may end up on another site.
 */
export function compileCss(source: string, target: CssTarget, origin = ''): CompiledCss {
  const broken = unclosed(source)
  if (broken) return broken
  let root
  try { root = postcss.parse(source) } catch (e) {
    const err = e as { reason?: string, line?: number }
    const reason = err.reason ?? String(e)
    return { error: PROBLEM[Object.keys(PROBLEM).find(k => reason.startsWith(k)) ?? ''] ?? reason, line: err.line ?? 1 }
  }
  root.walkAtRules(r => { if (DROPPED.has(r.name.toLowerCase())) r.remove() })
  root.walkDecls(d => {
    if (d.value.toLowerCase().includes(UPLOAD)) d.value = d.value.replace(FILE_URL_RE, (all, _, file) => file ? `url("${origin}/files/${dropExt(file)}")` : all)
  })
  const tree = typeof target === 'object' && 'tree' in target ? target : null
  // Named after the page: two pages open side by side must not share an order.
  const treeLayer = tree && `myo-tree.p${tree.tree}-${tree.n}`
  if (target === 'document' || tree?.document) return { css: `@layer ${treeLayer ?? 'myo-workspace'}{${root.toString()}}` }

  root.walkDecls(d => {
    // An escaped name (`p\6fsition`) would hide from the check below; no real sheet writes one.
    if (d.prop.includes('\\') || (d.prop.toLowerCase() === 'position' && !POSITIONS.test(d.value.trim()))) d.remove()
  })
  // The scope's own root stands for the document's, so one sheet sets its variables the same way in both.
  root.walkRules(r => { r.selector = r.selector.replace(/:root(?![\w-])/g, ':scope') })
  const hoisted: ChildNode[] = []
  root.each(n => { if (n.type === 'atrule' && HOISTED.has((n as AtRule).name.toLowerCase())) { hoisted.push(n) } })
  hoisted.forEach(n => n.remove())
  const [layer, scope] = target === 'bodies' ? ['myo-workspace', '.prose-myo']
    : tree ? [treeLayer!, `[data-myo-tree="${tree.tree}"] .prose-myo`]
    : ['myo-page', `[data-myo-css~="${(target as { page: string }).page}"]`]
  const css = `${hoisted.map(String).join('\n')}@scope (${scope}){${root.toString()}}`
  return { css: typeof target === 'object' && 'unlayered' in target && target.unlayered ? css : `@layer ${layer}{${css}}` }
}

/** Compiled CSS as the text of an HTML <style> element, which ends at the first `</`. */
export const styleText = (css: string) => css.replace(/<(?=[/!])/g, '\\3c ')
