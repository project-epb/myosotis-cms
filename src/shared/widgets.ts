// Tabs and sideways galleries in a rendered body, in the browser: the admin and the public site. Their HTML reads well
// as it is (stacked sections, a row that scrolls); here it gets its buttons.
//
// A component takes the content passed to it as HTML and puts that back in the page, as often as it renders anew. The
// buttons then come back without their listeners, or not at all. So nothing is ever bound to them: the document
// listens, and everything it needs to know is read from the DOM.

/** HTML a component put in the page: content passed to it, or a Markdown page it imports (components/runtime.tsx). */
const BODY = '[data-myo-body]'
const EDGES = `${BODY}, [data-myo-component], [data-myo-preview], [data-myo-filled]`

/** What `selector` finds in `root`. In a component's body, not what further components in there rendered: React breaks when somebody else moves its elements. */
export function findIn(root: Element, selector: string): HTMLElement[] {
  const all = [...root.querySelectorAll<HTMLElement>(selector)]
  return root.matches(BODY) ? all.filter(el => el.closest(EDGES) === root) : all
}

/** Calls `enhance` with each component's body that appears or changes from now on, before it is painted. */
export function watchBodies(enhance: (body: Element) => void) {
  new MutationObserver(records => {
    const bodies = new Set<Element>()
    for (const { target, addedNodes } of records) {
      const around = (target as Element).closest(BODY)
      if (around) bodies.add(around)
      for (const n of addedNodes) {
        if (!(n instanceof Element)) continue
        if (n.matches(BODY)) bodies.add(n)
        for (const b of n.querySelectorAll(BODY)) bodies.add(b)
      }
    }
    for (const b of bodies) if (b.isConnected) enhance(b)
  }).observe(document.body, { childList: true, subtree: true })
}

/** Tab groups and galleries done. Not a mark in the HTML: a copy of one would carry it. */
const done = new WeakSet<Element>()

let listening = false
function listen() {
  if (listening) return
  listening = true
  // Capturing: a component may stop events on their way up.
  document.addEventListener('click', e => {
    const button = (e.target as Element).closest?.<HTMLButtonElement>('.tabs-live > .tab-bar > button, .gallery-stage > button, .gallery-dots > button')
    if (!button) return
    if (button.parentElement!.classList.contains('tab-bar')) pickTab(button)
    else if (button.parentElement!.classList.contains('gallery-dots')) jump(button)
    else turn(button)
  }, true)
  document.addEventListener('keydown', e => {
    const button = (e.target as Element).closest?.('.tabs-live > .tab-bar > button')
    if (!button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    const all = [...button.parentElement!.children], at = all.indexOf(button)
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: -1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    pickTab(all.at(to % all.length)!)
  }, true)
  // The current dot of a slideshow that plays fills up, and when full the next picture comes. The stylesheet stops it and
  // begins it anew, for a pointer over it for one: there is no timer to keep in step.
  document.addEventListener('animationend', e => {
    const dot = e.target as HTMLElement
    if (e.animationName !== 'gallery-auto' || !dot.matches('.gallery-dots > button')) return
    turn(dot.closest('.gallery-stage')!.children[1])
    // Something held the row, a finger for one: the same dot is still the current one, and full.
    setTimeout(() => { if (dot.ariaCurrent) { dot.ariaCurrent = null; void dot.offsetWidth; dot.ariaCurrent = 'true' } }, 1500)
  }, true)
  document.addEventListener('scroll', e => { if (isRow(e.target)) showPlace(e.target) }, { capture: true, passive: true })
  // Browsers leave a picture they focus half out of view. Not for a press of the mouse: the picture would move from under it.
  document.addEventListener('focusin', e => {
    const el = e.target as HTMLElement
    if (isRow(el.closest('.gallery-items')) && el.matches(':focus-visible')) el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, true)
}

// ---- tabs ----

/** Shows a button's tab, with the focus on the button: Safari does not focus one that is clicked, and the arrow keys start from there. */
function pickTab(button: Element) {
  select(button)
  ;(button as HTMLElement).focus()
}

function select(button: Element) {
  const bar = button.parentElement!
  tabsOf(bar.parentElement!).forEach((tab, i) => {
    const b = bar.children[i] as HTMLElement, on = b === button
    tab.hidden = !on
    b.classList.toggle('active', on)
    b.ariaSelected = String(on)
    // One stop for the Tab key; the arrow keys go on from there.
    b.tabIndex = on ? 0 : -1
  })
}

const tabsOf = (group: Element) => [...group.children].filter((c): c is HTMLElement => c.classList.contains('tab'))

/** `::::tabs` render as stacked sections (readable without JS, e.g. through the CMS); here they become switchable tabs. */
export function enhanceTabs(root: Element) {
  listen()
  for (const group of findIn(root, '.tabs')) {
    const tabs = tabsOf(group)
    if (done.has(group) || !tabs.length) continue
    done.add(group)
    const copied = group.querySelector(':scope > .tab-bar')
    if (copied) { connect(copied, tabs); continue }
    const bar = document.createElement('div')
    bar.className = 'tab-bar'
    bar.role = 'tablist'
    tabs.forEach((tab, i) => {
      const title = tab.querySelector(':scope > .tab-title')
      const button = document.createElement('button')
      button.type = 'button'
      button.role = 'tab'
      button.textContent = title?.textContent?.trim() || `标签 ${i + 1}`
      bar.appendChild(button)
      title?.remove()
      tab.role = 'tabpanel'
    })
    connect(bar, tabs)
    group.insertBefore(bar, group.firstChild)
    group.classList.add('tabs-live')
    select(bar.children[0])
  }
}

let groups = 0
/** Ties each button to its tab. Again for a copy: the group it was made from may still be in the page, under the same ids. */
function connect(bar: Element, tabs: HTMLElement[]) {
  const group = ++groups
  tabs.forEach((tab, i) => {
    const button = bar.children[i]
    button.id = `myo-tab-${group}-${i + 1}`
    tab.id = `myo-tabpanel-${group}-${i + 1}`
    button.setAttribute('aria-controls', tab.id)
    tab.setAttribute('aria-labelledby', button.id)
  })
}

// ---- galleries ----

const isRow = (el: unknown): el is HTMLElement => el instanceof HTMLElement && el.matches('.gallery-stage > .gallery-items')
/** A slideshow that plays goes round. */
const isRound = (stage: Element) => !!stage.parentElement!.style.getPropertyValue('--auto')
const isStrip = (stage: Element) => stage.parentElement!.classList.contains('gallery-strip')

function turn(button: Element) {
  const stage = button.parentElement!, items = stage.querySelector<HTMLElement>(':scope > .gallery-items')
  if (!items) return
  // A strip goes less than its width, so that a picture cut by the edge is seen whole next.
  const by = (button === stage.firstElementChild ? -1 : 1) * (isStrip(stage) ? 0.8 : 1) * items.clientWidth
  const to = items.scrollLeft + by, still = matchMedia('(prefers-reduced-motion: reduce)').matches
  if (isRound(stage) && (to < -2 || to > items.scrollWidth - items.clientWidth + 2)) {
    // Not past all the others.
    items.scrollTo({ left: by < 0 ? items.scrollWidth : 0, behavior: 'instant' })
    if (!still) items.animate({ opacity: [0.2, 1] }, 350)
  } else items.scrollBy({ left: by, behavior: still ? 'auto' : 'smooth' })
}

/** To the picture a dot stands for. */
function jump(dot: Element) {
  const dots = dot.parentElement!, items = dots.parentElement!.querySelector<HTMLElement>(':scope > .gallery-items')
  if (!items) return
  const to = [...dots.children].indexOf(dot), near = Math.abs(to - Math.round(items.scrollLeft / (items.clientWidth || 1))) < 2
  // Further away, all the pictures between would fly past.
  items.scrollTo({ left: to * items.clientWidth, behavior: near && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' })
}

/** Which buttons lead anywhere, and which picture it is. */
function showPlace(items: HTMLElement) {
  const stage = items.parentElement!, count = stage.querySelector(':scope > .gallery-count'), dots = stage.querySelector(':scope > .gallery-dots')
  const [back, next] = stage.querySelectorAll<HTMLButtonElement>(':scope > button')
  const most = items.scrollWidth - items.clientWidth
  const at = Math.round(items.scrollLeft / (items.clientWidth || 1))
  if (count) count.textContent = `${at + 1} / ${items.children.length}`
  if (dots && dots.children[at]?.ariaCurrent !== 'true') {
    for (const [i, t] of [...dots.children].entries()) t.ariaCurrent = i === at ? 'true' : null
    const now = dots.children[at] as HTMLElement | undefined
    // Only the row itself: scrollIntoView would move the page too.
    if (now) dots.scrollLeft = now.offsetLeft - (dots.clientWidth - now.offsetWidth) / 2
  }
  back.disabled = items.scrollLeft < 2 && !isRound(stage)
  next.disabled = items.scrollLeft > most - 2 && !isRound(stage)
  back.hidden = next.hidden = most < 2
}

/** So many dots are seen at once (`.gallery-dots` in images.css). */
const MANY = 10

/** The smallest copy of an item's picture, as CSS. */
function smallest(item: Element) {
  const img = item.querySelector('img'), src = img?.getAttribute('srcset')?.trim().split(/\s/)[0] || img?.getAttribute('src')
  return src ? `url(${JSON.stringify(new URL(src, document.baseURI).href)})` : ''
}

/**
 * Buttons for the galleries that scroll sideways; for `slideshow` also a dot for each picture, and each
 * picture blurred behind itself. Without them they only scroll.
 */
export function enhanceGalleries(root: Element) {
  listen()
  for (const items of findIn(root, ':is(.gallery-slideshow, .gallery-strip) .gallery-items')) {
    if (done.has(items) || items.children.length < 2) continue
    done.add(items)
    if (!items.parentElement!.classList.contains('gallery-stage')) {
      const stage = document.createElement('div')
      stage.className = 'gallery-stage'
      items.insertAdjacentElement('afterend', stage)
      for (const label of isStrip(stage) ? ['往左滑', '往右滑'] : ['上一张', '下一张']) {
        const b = document.createElement('button')
        b.type = 'button'
        b.ariaLabel = label
        stage.appendChild(b)
      }
      stage.appendChild(items)
      if (!isStrip(stage)) {
        const dots = document.createElement('div')
        dots.className = 'gallery-dots'
        for (const [i, item] of [...items.children].entries()) {
          const dot = document.createElement('button')
          dot.type = 'button'
          dot.ariaLabel = `第 ${i + 1} 张`
          // The two buttons do for the keyboard; dozens of stops would be in the way.
          dot.tabIndex = -1
          dots.appendChild(dot)
          ;(item as HTMLElement).style.setProperty('--pic', smallest(item))
        }
        // More than fit: the dots say about where, not which.
        if (items.children.length > MANY) {
          const count = document.createElement('div')
          count.className = 'gallery-count'
          stage.appendChild(count)
        }
        stage.appendChild(dots)
      }
    }
    // Also when a closed tab or toggle it is in opens: it has no width until then.
    new ResizeObserver(() => showPlace(items)).observe(items)
    // It does not play where nobody sees it.
    if (isRound(items.parentElement!)) new IntersectionObserver(([e]) => items.parentElement!.classList.toggle('gallery-away', !e.isIntersecting), { threshold: 0.5 }).observe(items)
  }
}
