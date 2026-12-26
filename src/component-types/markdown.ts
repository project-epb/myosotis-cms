import { fromHtml } from 'hast-util-from-html'
import type { Nodes } from 'hast'

/** Text for the inside of a JSDoc comment: on one line, its star-slash kept apart by a character that does not show. */
const comment = (text: string) => text.replace(/\s+/g, ' ').trim().replace(/\*\//g, '*\u200b/')

/**
 * What importing a Markdown page gives, as a declaration file. `html` is the body with its params left as markers
 * (shared/include.ts). The runtime shows whatever it is passed as text, hence the one type for all of them.
 */
export function markdownDeclaration(title: string, html: string) {
  const params = new Map<string, string | undefined>()
  const visit = (node: Nodes) => {
    if (node.type === 'element' && typeof node.properties.dataMyoParam === 'string') {
      const name = node.properties.dataMyoParam, fallback = node.properties.dataDefault
      params.set(name, params.get(name) ?? (typeof fallback === 'string' ? fallback : undefined))
    }
    if ('children' in node) node.children.forEach(visit)
  }
  visit(fromHtml(html, { fragment: true }))
  // Always the content passed in, never a param.
  params.delete('children')
  const props = [...params].map(([name, fallback]) =>
    `${fallback ? `  /** @default ${comment(fallback)} */\n` : ''}  ${JSON.stringify(name)}?: string | number | boolean\n`)
  return `import type { ReactNode } from 'react'
export interface Props {
${props.join('')}  /** 填入页面 \`::slot\` 位置的内容 */
  children?: ReactNode
}
/** Markdown 页面「${comment(title) || '未命名'}」 */
export default function MarkdownPage(props: Props): ReactNode
`
}
