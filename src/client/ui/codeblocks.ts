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

/** Buttons for the galleries that scroll sideways, and which picture it is for `slideshow`. Without them they only scroll. */
export function enhanceGalleries(root: HTMLElement) {
  for (const items of root.querySelectorAll<HTMLElement>(':is(.gallery-slideshow, .gallery-strip) > .gallery-items')) {
    const total = items.children.length, strip = items.parentElement!.classList.contains('gallery-strip')
    if (total < 2) continue
    const stage = document.createElement('div'), count = document.createElement('div')
    stage.className = 'gallery-stage'
    count.className = 'gallery-count'
    if (!strip) items.insertAdjacentElement('afterend', count)
    items.insertAdjacentElement('afterend', stage)
    const [back, next] = (strip ? ['往左滑', '往右滑'] : ['上一张', '下一张']).map((label, i) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.ariaLabel = label
      // A strip goes less than its width, so that a picture cut by the edge is seen whole next.
      b.onclick = () => items.scrollBy({ left: (i ? 1 : -1) * (strip ? 0.8 : 1) * items.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
      return b
    })
    for (const el of [back, next, items]) stage.appendChild(el)
    const show = () => {
      const most = items.scrollWidth - items.clientWidth
      count.textContent = `${Math.round(items.scrollLeft / (items.clientWidth || 1)) + 1} / ${total}`
      back.disabled = items.scrollLeft < 2
      next.disabled = items.scrollLeft > most - 2
      back.hidden = next.hidden = most < 2
    }
    items.addEventListener('scroll', show, { passive: true })
    // Browsers leave a picture they focus half out of view. Not for a press of the mouse: the picture would move from under it.
    items.addEventListener('focusin', e => { const el = e.target as HTMLElement; if (el.matches(':focus-visible')) el.scrollIntoView({ block: 'nearest', inline: 'nearest' }) })
    // Also when a closed tab or toggle it is in opens: it has no width until then.
    new ResizeObserver(show).observe(items)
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
