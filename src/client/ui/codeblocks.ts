// Client-side upgrades for rendered code blocks: Mermaid diagrams through pele, everything else through
// shiki. Both load lazily, so pages without code pay nothing. On any failure the plain block stays.

let shiki: Promise<typeof import('shiki')> | null = null
let pele: Promise<typeof import('pele/lazy')> | null = null

export function enhanceCodeBlocks(root: HTMLElement) {
  for (const code of root.querySelectorAll<HTMLElement>('pre > code')) {
    const pre = code.parentElement!
    if (pre.dataset.enhanced) continue
    pre.dataset.enhanced = '1'
    const lang = /language-([\w+#-]+)/.exec(code.className)?.[1]?.toLowerCase() ?? ''
    const source = code.textContent ?? ''
    const title = code.dataset.title
    if (lang === 'mermaid') void diagram(pre, source, title)
    else if (lang) void highlight(pre, source, lang, title)
  }
}

/** Where the block comes from (shared/markdown.ts, trackNode), kept on what replaces it. */
function keepPlace(pre: HTMLElement, by: HTMLElement) {
  const code = pre.querySelector<HTMLElement>('code')
  for (const k of ['myoAt', 'myoFrom']) { const v = code?.dataset[k]; if (v) by.dataset[k] = v }
}

async function diagram(pre: HTMLElement, source: string, title?: string) {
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
      await mountAsync(canvas, source)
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
    out.dataset.enhanced = '1'
    if (title) out.dataset.title = title
    keepPlace(pre, out)
    pre.replaceWith(out)
  } catch { /* unknown language or load failure: keep the plain block */ }
}

/** Buttons and a count for `:::gallery{mode=slideshow}`, which only scrolls without them. */
export function enhanceSlideshows(root: HTMLElement) {
  for (const items of root.querySelectorAll<HTMLElement>('.gallery-slideshow > .gallery-items')) {
    const total = items.children.length
    if (total < 2) continue
    const stage = document.createElement('div'), count = document.createElement('div')
    stage.className = 'gallery-stage'
    count.className = 'gallery-count'
    items.insertAdjacentElement('afterend', count)
    items.insertAdjacentElement('afterend', stage)
    const [back, next] = ['上一张', '下一张'].map((label, i) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.ariaLabel = label
      b.onclick = () => items.scrollBy({ left: (i ? 1 : -1) * items.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
      return b
    })
    for (const el of [back, next, items]) stage.appendChild(el)
    const show = () => {
      const at = Math.round(items.scrollLeft / (items.clientWidth || 1))
      count.textContent = `${at + 1} / ${total}`
      back.disabled = at === 0
      next.disabled = at === total - 1
    }
    items.addEventListener('scroll', show, { passive: true })
    show()
  }
}

/** `::::tabs` render as stacked sections (readable without JS, e.g. through the CMS); here they become switchable tabs. */
export function enhanceTabs(root: HTMLElement) {
  for (const group of root.querySelectorAll<HTMLElement>('.tabs')) {
    if (group.dataset.enhanced) continue
    group.dataset.enhanced = '1'
    const tabs = [...group.children].filter((c): c is HTMLElement => c.classList.contains('tab'))
    if (!tabs.length) continue
    const bar = document.createElement('div')
    bar.className = 'tab-bar'
    const select = (i: number) => tabs.forEach((t, j) => {
      t.hidden = i !== j
      bar.children[j]?.classList.toggle('active', i === j)
    })
    tabs.forEach((t, i) => {
      const title = t.querySelector(':scope > .tab-title')
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.textContent = title?.textContent?.trim() || `标签 ${i + 1}`
      btn.addEventListener('click', () => select(i))
      bar.appendChild(btn)
      title?.remove()
    })
    group.insertBefore(bar, group.firstChild)
    group.classList.add('tabs-live')
    select(0)
  }
}
