// Puts rendered HTML in the page in place of what was there, and leaves alone what is the same: pictures, diagrams,
// components, the tab that is open. A block that only moved in the source is the same; its place is brought up to date.

/** Where content was written (shared/markdown.ts), which any edit above it changes. */
const PLACE = ['data-myo-at', 'data-myo-from']
const PLACED = PLACE.map(a => `[${a}]`).join()

/** A piece of the HTML as it was rendered. `node` is it as it was put in the page; what is there now, see `shownFor`. */
interface Piece {
  node: Node
  /** Its HTML without places. */
  key: string
  places: (string | null)[]
  /** Of what may change in part: its own tag, and what is in it. */
  shell?: string
  parts?: Piece[]
  /** The content of each component in it that is in no other. */
  components: string[]
}

/** What took a node's place in the page since it was put there: a drawn diagram, coloured code, or what waits for them. */
const shown = new WeakMap<Node, Node>()
export function shownFor(node: Node) {
  for (let n = shown.get(node); n; n = shown.get(n)) node = n
  return node
}
export const showFor = (node: Node, by: Node | null) => { if (by) shown.set(node, by); else shown.delete(node) }

/** For each of `next` which of `old` it is, or -1: as many as possible, in the same order. */
export function sameBlocks(old: string[], next: string[]): number[] {
  const out = next.map(() => -1)
  let a = 0, end = 0
  while (a < old.length && a < next.length && old[a] === next[a]) { out[a] = a; a++ }
  while (end < old.length - a && end < next.length - a && old[old.length - 1 - end] === next[next.length - 1 - end]) { end++; out[next.length - end] = old.length - end }
  const n = old.length - end - a, m = next.length - end - a
  // Another text altogether.
  if (!n || !m || n * m > 1e6) return out
  const w = m + 1, best = new Uint32Array((n + 1) * w)
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    best[i * w + j] = old[a + i] === next[a + j] ? best[(i + 1) * w + j + 1] + 1 : Math.max(best[(i + 1) * w + j], best[i * w + j + 1])
  for (let i = 0, j = 0; i < n && j < m;) {
    if (old[a + i] === next[a + j]) out[a + j++] = a + i++
    else if (best[(i + 1) * w + j] >= best[i * w + j + 1]) i++
    else j++
  }
  return out
}

/** What only holds other blocks. A gallery is one thing: its pictures are moved about, and it goes by how many there are. */
const HOLDS = 'ul, ol, li, blockquote, details, .callout, .columns, .column, .tabs, .tab'

const without = (el: Element) => {
  const all = el.matches(PLACED) ? [el, ...el.querySelectorAll(PLACED)] : [...el.querySelectorAll(PLACED)]
  const places = all.flatMap(e => PLACE.map(a => e.getAttribute(a)))
  for (const e of all) for (const a of PLACE) e.removeAttribute(a)
  const html = el.outerHTML, shell = (el.cloneNode(false) as Element).outerHTML
  all.forEach((e, i) => PLACE.forEach((a, k) => { const v = places[i * PLACE.length + k]; if (v !== null) e.setAttribute(a, v) }))
  return { html, shell, places }
}

function read(node: Node): Piece {
  if (!(node instanceof Element)) return { node, key: `${node.nodeType}${node.nodeValue}`, places: [], components: [] }
  const { html, shell, places } = without(node)
  const outer = '[data-myo-component]', found = node.matches(outer) ? [node] : [...node.querySelectorAll(outer)].filter(e => !e.parentElement!.closest(outer))
  const piece: Piece = { node, key: html, places, components: found.map(e => e.innerHTML) }
  if (node.matches(HOLDS)) {
    piece.parts = [...node.childNodes].map(read)
    // The buttons of tabs are made once, from their titles.
    piece.shell = shell + (node.matches('.tabs') ? JSON.stringify([...node.children].map(t => t.querySelector(':scope > .tab-title')?.textContent ?? null)) : '')
  }
  return piece
}

/** The code block a piece is, if it is one to draw or colour. */
const codeIn = (node: Node) => node instanceof HTMLElement && node.matches('pre') && node.querySelector(':scope > code[class*="language-"]') ? node : null

export interface Patched {
  /** Components that stay, with the content that is passed to them as it is now. */
  stay: { el: Element, content: string }[]
  /** Sideways galleries that are new, and how far the one in their place was scrolled. */
  rows: { el: Element, left: number }[]
}

const pieces = new WeakMap<Element, Piece[]>()

/**
 * `redraw(was, pre)` is to put the code block `pre` in place of `was`, another one or what came of it, once it is
 * drawn (codeblocks.ts): until then `was` stays.
 */
export function patchBody(root: Element, html: string, redraw: (was: HTMLElement, pre: HTMLElement) => void): Patched {
  const done: Patched = { stay: [], rows: [] }
  const t = document.createElement('template')
  t.innerHTML = html
  const next = [...document.importNode(t.content, true).childNodes].map(read), old = pieces.get(root)
  if (!old) root.replaceChildren(...next.map(p => p.node))
  else patch(root, old, next)
  pieces.set(root, next)
  return done

  /** What a piece is in right below `within`: the split view puts boxes around blocks (split-cut.ts). Null when somebody took it out. */
  function topOf(p: Piece, within: Node) {
    let n: Node | null = shownFor(p.node)
    while (n && n.parentNode !== within) n = n.parentNode
    return n as ChildNode | null
  }

  function patch(within: Node, old: Piece[], next: Piece[]) {
    const same = sameBlocks(old.map(p => p.key), next.map(p => p.key)), kept = new Set(same)
    // Between two that stay, what is new takes the place of what was there, kind by kind.
    let from = 0
    for (let j = 0; j < next.length;) {
      if (same[j] >= 0) { from = same[j++] + 1; continue }
      let end = j
      while (end < next.length && same[end] < 0) end++
      const to = end < next.length ? same[end] : old.length
      for (; j < end; j++) {
        const at = old.findIndex((p, i) => i >= from && i < to && !kept.has(i) && alike(p, next[j]))
        if (at >= 0) { same[j] = at; kept.add(at); from = at + 1 }
      }
    }
    // Pictures of what goes away, to be put in what comes: a new element would be blank until it has decoded.
    const pictures: HTMLImageElement[] = [], rows: number[] = []
    old.forEach((p, i) => {
      if (kept.has(i)) return
      const n = shownFor(p.node)
      if (n instanceof HTMLImageElement) pictures.push(n)
      else if (n instanceof Element) pictures.push(...[...n.querySelectorAll('img')].filter(i => !i.closest('[data-myo-component], .view-embed')))
      if (n instanceof Element) rows.unshift(...[...n.querySelectorAll('.gallery-items')].map(r => r.scrollLeft).reverse())
    })
    let before: ChildNode | null = null
    for (let j = next.length - 1; j >= 0; j--) {
      const p = next[j], was = old[same[j]], top = was && topOf(was, within)
      // One that is not there any more, the title of a tab for one, was taken out on purpose.
      if (was && top) {
        keep(was, p)
        before = top
      } else if (!was) {
        within.insertBefore(p.node, before)
        before = p.node as ChildNode
        // The runtime may put the component that was there before in its place (components/runtime.tsx, moveOver).
        p.node.addEventListener('myo-moved', e => { if (e.target === p.node) showFor(p.node, (e as CustomEvent<Element>).detail) })
        if (p.node instanceof Element) for (const el of [...p.node.querySelectorAll('.gallery-items')].reverse()) { const left = rows.shift(); if (left) done.rows.push({ el, left }) }
        for (const img of p.node instanceof HTMLImageElement ? [p.node] : p.node instanceof Element ? p.node.querySelectorAll('img') : []) {
          const at = pictures.findIndex(o => o.getAttribute('src') === img.getAttribute('src'))
          if (at < 0) continue
          const [o] = pictures.splice(at, 1)
          for (const a of [...o.attributes]) if (!img.hasAttribute(a.name)) o.removeAttribute(a.name)
          for (const a of img.attributes) if (o.getAttribute(a.name) !== a.value) o.setAttribute(a.name, a.value)
          img.replaceWith(o)
          if (img === p.node) { p.node = o; before = o as Node as ChildNode }
        }
      }
    }
    old.forEach((p, i) => { if (!kept.has(i)) topOf(p, within)?.remove() })
  }

  function alike(was: Piece, p: Piece) {
    return p.shell !== undefined ? p.shell === was.shell : !!codeIn(p.node) && !!codeIn(was.node)
  }

  /** `p` is `was`, which stays in the page: as it is, or changed in part. */
  function keep(was: Piece, p: Piece) {
    const el = shownFor(was.node)
    if (was.key !== p.key && p.parts) {
      if (el instanceof Element) place(el, was.places.slice(0, PLACE.length), p.places.slice(0, PLACE.length), true)
      patch(el, was.parts!, p.parts)
      p.node = was.node
      return
    }
    if (was.key !== p.key) { redraw(el as HTMLElement, p.node as HTMLElement); return }
    if (el instanceof Element && was.places.some((v, i) => v !== p.places[i])) place(el, was.places, p.places, false)
    if (p.components.length && el instanceof Element) {
      const live = el.matches('[data-myo-component]') ? [el] : [...el.querySelectorAll('[data-myo-component]')].filter(e => !e.parentElement!.closest('[data-myo-component]'))
      if (live.length === p.components.length) live.forEach((e, i) => done.stay.push({ el: e, content: p.components[i] }))
    }
    inherit(was, p)
  }
  function inherit(was: Piece, p: Piece) {
    p.node = was.node
    p.parts?.forEach((q, i) => inherit(was.parts![i], q))
  }

  /** By what they were, not one by one: what is in the page has been drawn, moved about and copied since. */
  function place(el: Element, was: (string | null)[], now: (string | null)[], only: boolean) {
    const to = new Map<string, string>()
    was.forEach((v, i) => { const n = now[i]; if (v !== null && n !== null) to.set(PLACE[i % PLACE.length] + v, n) })
    for (const e of only ? [el] : [el, ...el.querySelectorAll(PLACED)]) for (const a of PLACE) {
      const v = e.getAttribute(a), n = v !== null && to.get(a + v)
      if (typeof n === 'string' && n !== v) e.setAttribute(a, n)
    }
  }
}
