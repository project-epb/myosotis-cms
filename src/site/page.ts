// The script of every page on the public site, share links and previews. vite.config.ts bundles it, and
// server/site.ts writes it into the page.
import { applySafeModeParam, inSafeMode, leaveSafeMode } from '@/shared/safe-mode'
import { formatTime } from '@/shared/time'
import { startShow } from '@/shared/slide-show'
import { enhanceGalleries, enhanceTabs, findIn, watchBodies } from '@/shared/widgets'

applySafeModeParam(location.search)
if (inSafeMode()) {
  const bar = document.createElement('div')
  bar.className = 'safe-mode-bar'
  bar.textContent = '安全模式：不运行任何用户代码 '
  const out = document.createElement('button')
  out.textContent = '退出'
  out.onclick = () => { leaveSafeMode(); location.reload() }
  bar.appendChild(out)
  document.body.appendChild(bar)
}

const PELE = 'https://cdn.jsdelivr.net/npm/pele@1/+esm', SHIKI = 'https://esm.sh/shiki@4'
const load = <T>(url: string) => import(/* @vite-ignore */ url) as Promise<T>

const codes = new WeakSet<Element>()
function enhanceCode(root: Element) {
  for (const code of findIn(root, 'pre > code[class*="language-"]')) {
    if (codes.has(code)) continue
    codes.add(code)
    // Without its library, or when that cannot read it, the plain block stays.
    void (code.className.includes('language-mermaid') ? diagram(code) : highlight(code)).catch(() => {})
  }
}

async function diagram(code: HTMLElement) {
  const { mount } = await load<typeof import('pele')>(PELE)
  const pre = code.parentElement!, figure = document.createElement('figure'), canvas = document.createElement('div')
  figure.className = 'diagram'
  figure.appendChild(canvas)
  pre.replaceWith(figure)
  try { mount(canvas, code.textContent ?? '') } catch { figure.replaceWith(pre) }
}

async function highlight(code: HTMLElement) {
  const { codeToHtml, bundledLanguages } = await load<typeof import('shiki')>(SHIKI)
  const lang = /language-([\w+#-]+)/.exec(code.className)?.[1]
  if (!lang || !(lang in bundledLanguages)) return
  const holder = document.createElement('template')
  holder.innerHTML = await codeToHtml(code.textContent ?? '', { lang, themes: { light: 'github-light', dark: 'github-dark' }, defaultColor: false })
  const out = holder.content.firstElementChild as HTMLElement
  if (code.dataset.title) out.dataset.title = code.dataset.title
  code.parentElement!.replaceWith(out)
}

function enhance(root: Element) {
  enhanceTabs(root)
  enhanceGalleries(root)
  enhanceCode(root)
}
enhance(document.body)
// Times in views come in UTC (`moment` in server/site.ts).
for (const time of document.querySelectorAll<HTMLTimeElement>('.site-table time, .site-card time')) time.textContent = formatTime(Date.parse(time.dateTime))
if (document.querySelector('[data-myo-component]')) watchBodies(enhance)

// Slides: a show, with the page's foot in its bar.
const stage = document.querySelector<HTMLElement>('.site-deck')
if (stage) startShow(stage, { hash: true, extra: [...stage.querySelectorAll('.site-foot')] })

// Body images open their original full screen; any click or Esc closes it. The thumbnail shows until it loads.
document.addEventListener('click', e => {
  const img = (e.target as Element).closest?.<HTMLImageElement>('article img[data-full]')
  if (!img || img.closest('a')) return
  const box = document.createElement('div')
  box.className = 'lightbox'
  const big = new Image()
  big.alt = img.alt
  big.src = img.currentSrc || img.src
  box.appendChild(big)
  const full = new Image()
  full.onload = () => { big.src = full.src }
  full.src = img.dataset.full!
  const key = (k: KeyboardEvent) => { if (k.key === 'Escape') close() }
  const close = () => { box.remove(); removeEventListener('keydown', key) }
  box.onclick = close
  addEventListener('keydown', key)
  document.body.appendChild(box)
})
