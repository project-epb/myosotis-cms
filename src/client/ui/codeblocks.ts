// Client-side upgrades for rendered code blocks: Mermaid diagrams through pele, everything else through
// shiki. Both load lazily, so pages without code pay nothing. On any failure the plain block stays.

import { findIn } from '@/shared/widgets'
import { showFor } from './patch'

let shiki: Promise<typeof import('shiki')> | null = null
let pele: Promise<typeof import('pele/lazy')> | null = null

/** Not a mark in the HTML: a component copies the content passed to it, and the copy of a block still being drawn would carry the mark. */
const done = new WeakSet<Element>()

/** `enlarge`: clicking a diagram there opens it over the window (DiagramViewer.tsx). */
export function enhanceCodeBlocks(root: Element, enlarge = false) {
  for (const code of findIn(root, 'pre > code')) {
    const pre = code.parentElement!
    if (!done.has(pre)) void enhance(pre, pre, enlarge)
  }
}

/** The block each piece of the page is to give way to. */
const awaited = new WeakMap<Element, HTMLElement>()

/** `pre` comes in place of `was` once it is drawn, for what is written in to change without a flicker. A diagram stays until there is another: half written it is none. */
export function redrawCodeBlock(was: HTMLElement, pre: HTMLElement, enlarge = false) {
  keepPlace(pre, was)
  showFor(pre, was)
  void enhance(was, pre, enlarge)
}

async function enhance(was: HTMLElement, pre: HTMLElement, enlarge: boolean) {
  done.add(pre)
  awaited.set(was, pre)
  const code = pre.querySelector('code')!, lang = /language-([\w+#-]+)/.exec(code.className)?.[1]?.toLowerCase() ?? '', source = code.textContent ?? ''
  let by: HTMLElement | null = null, error: unknown
  try { by = lang === 'mermaid' ? await diagram(source, code.dataset.title, enlarge && !was.closest('[data-myo-component]')) : lang ? await highlight(source, lang, code.dataset.title) : null } catch (e) { error = e }
  // Written in again since.
  if (awaited.get(was) !== pre) return
  if (error) {
    if (was.matches('figure.diagram')) return
    // Unsupported or invalid: the source with a quiet note.
    pre.dataset.error = error instanceof Error ? error.message : String(error)
    pre.classList.add('diagram-error')
  }
  if (by) {
    // Coloured code is a `pre` as well: taken up again, it would be waited for in place of what is written next.
    done.add(by)
    keepPlace(was === pre ? pre : was, by)
  }
  const to = by ?? pre
  if (to === was) return
  if (was.style.getPropertyValue('--blank')) to.style.setProperty('--blank', was.style.getPropertyValue('--blank'))
  was.replaceWith(to)
  showFor(pre, by)
}

/** Where the block comes from (shared/markdown.ts, trackNode), kept on what replaces it. */
function keepPlace(from: HTMLElement, by: HTMLElement) {
  const at = from.matches('[data-myo-at]') ? from : from.querySelector<HTMLElement>('code')
  const to = by.matches('pre:not(.shiki)') ? by.querySelector<HTMLElement>('code')! : by
  for (const k of ['myoAt', 'myoFrom']) { const v = at?.dataset[k]; if (v) to.dataset[k] = v }
}

async function diagram(source: string, title: string | undefined, enlarge: boolean) {
  pele ??= import('pele/lazy')
  const load = await pele.catch(() => null)
  if (!load) return null // The code block stays.
  const box = document.createElement('figure')
  box.className = 'diagram'
  const canvas = document.createElement('div')
  box.appendChild(canvas)
  if (title) { const cap = document.createElement('figcaption'); cap.textContent = title; box.appendChild(cap) }
  // It does not throw, but writes in the box what is wrong. Its own zooming would take the clicks and the wheel in the page.
  const { error } = await load.mountAsync(canvas, source, enlarge ? { zoom: false } : {})
  if (error) throw error
  if (enlarge) {
    box.tabIndex = 0
    box.setAttribute('aria-label', `${title || '流程图'}，按回车放大`)
  }
  return box
}

async function highlight(source: string, lang: string, title?: string) {
  try {
    shiki ??= import('shiki')
    const { codeToHtml, bundledLanguages } = await shiki
    if (!(lang in bundledLanguages)) return null
    const html = await codeToHtml(source, {
      lang,
      // Both themes are emitted as CSS variables; styles.css switches them with the colour scheme.
      themes: { light: 'one-light', dark: 'one-dark-pro' },
      defaultColor: false,
    })
    const tpl = document.createElement('template')
    tpl.innerHTML = html
    const out = tpl.content.firstElementChild as HTMLElement | null
    if (out && title) out.dataset.title = title
    return out && document.adoptNode(out)
  } catch { return null /* unknown language or load failure: keep the plain block */ }
}
