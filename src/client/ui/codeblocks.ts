// Client-side upgrades for rendered code blocks: Mermaid diagrams through pele, everything else through
// shiki. Both load lazily, so pages without code pay nothing. On any failure the plain block stays.

import { findIn } from '@/shared/widgets'

let shiki: Promise<typeof import('shiki')> | null = null
let pele: Promise<typeof import('pele/lazy')> | null = null

/** Not a mark in the HTML: a component copies the content passed to it, and the copy of a block still being drawn would carry the mark. */
const done = new WeakSet<Element>()

/** `enlarge`: clicking a diagram there opens it over the window (DiagramViewer.tsx). */
export function enhanceCodeBlocks(root: Element, enlarge = false) {
  for (const code of findIn(root, 'pre > code')) {
    const pre = code.parentElement!
    if (done.has(pre)) continue
    done.add(pre)
    const lang = /language-([\w+#-]+)/.exec(code.className)?.[1]?.toLowerCase() ?? ''
    const source = code.textContent ?? ''
    const title = code.dataset.title
    if (lang === 'mermaid') void diagram(pre, source, title, enlarge && !pre.closest('[data-myo-component]'))
    else if (lang) void highlight(pre, source, lang, title)
  }
}

/** Where the block comes from (shared/markdown.ts, trackNode), kept on what replaces it. */
function keepPlace(pre: HTMLElement, by: HTMLElement) {
  const code = pre.querySelector<HTMLElement>('code')
  for (const k of ['myoAt', 'myoFrom']) { const v = code?.dataset[k]; if (v) by.dataset[k] = v }
}

async function diagram(pre: HTMLElement, source: string, title: string | undefined, enlarge: boolean) {
  try {
    pele ??= import('pele/lazy')
    const { mountAsync } = await pele
    const box = document.createElement('figure')
    box.className = 'diagram'
    const canvas = document.createElement('div')
    box.appendChild(canvas)
    if (title) { const cap = document.createElement('figcaption'); cap.textContent = title; box.appendChild(cap) }
    keepPlace(pre, box)
    pre.replaceWith(box)
    try {
      // Its own zooming would take the clicks and the wheel in the page.
      await mountAsync(canvas, source, enlarge ? { zoom: false } : {})
      if (enlarge) {
        box.tabIndex = 0
        box.setAttribute('aria-label', `${title || '流程图'}，按回车放大`)
      }
    } catch (e) {
      // Unsupported or invalid diagram: put the source back with a quiet note.
      box.replaceWith(pre)
      pre.dataset.error = e instanceof Error ? e.message : String(e)
      pre.classList.add('diagram-error')
    }
  } catch { /* pele failed to load; the code block stays */ }
}

async function highlight(pre: HTMLElement, source: string, lang: string, title?: string) {
  try {
    shiki ??= import('shiki')
    const { codeToHtml, bundledLanguages } = await shiki
    if (!(lang in bundledLanguages)) return
    const html = await codeToHtml(source, {
      lang,
      // Both themes are emitted as CSS variables; styles.css switches them with the colour scheme.
      themes: { light: 'github-light', dark: 'github-dark' },
      defaultColor: false,
    })
    const tpl = document.createElement('template')
    tpl.innerHTML = html
    const out = tpl.content.firstElementChild as HTMLElement | null
    if (!out) return
    if (title) out.dataset.title = title
    keepPlace(pre, out)
    pre.replaceWith(out)
  } catch { /* unknown language or load failure: keep the plain block */ }
}
