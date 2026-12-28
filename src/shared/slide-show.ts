// Shows a deck (shared/slide-render.ts) one slide at a time: the public site's script and the admin. How it looks is in
// slides.css. The deck's HTML may be replaced under it, or changed by components: nothing is remembered about its elements.

/** From 0: the slide, among those shown, and how many of its steps are out. */
export interface At { slide: number, click: number }

/** A place on a slide, as shares of its width and height. */
export interface Spot { x: number, y: number }

export interface Show {
  at(): At
  go(at: At): void
  next(): void
  prev(): void
  /** The laser pointer of another window; null when it has left. */
  laser(spot: Spot | null): void
  stop(): void
}

export interface ShowOptions {
  /** Keep the slide in the address (`#5`), and start from it. */
  hash?: boolean
  start?: At
  onMove?: (at: At) => void
  /** Offers a way out: Esc and a button. */
  onExit?: () => void
  /** Put into the bar. */
  extra?: Element[]
}

/** What takes a click or a key of its own. */
const INTERACTIVE = 'a[href], button, input, select, textarea, label, summary, video, audio, iframe, [contenteditable], [role="button"], [role="slider"], [role="tab"], .show-bar'
const IDLE_MS = 2500

export const stepsOf = (slide: Element | undefined) => slide ? [...slide.querySelectorAll('.click')] : []
export const slidesIn = (stage: Element) => [...stage.querySelectorAll<HTMLElement>(':scope > .deck > .slide')]

/** Where on `slide` the pointer is; null when it is not on it. */
export function spotOn(slide: Element | null | undefined, e: { clientX: number, clientY: number }): Spot | null {
  if (!slide) return null
  const r = slide.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null
}

/** Puts the laser's dot on `slide`. */
export function pointLaser(dot: HTMLElement, slide: Element | null | undefined, spot: Spot | null) {
  dot.hidden = !slide || !spot
  if (!slide || !spot) return
  const r = slide.getBoundingClientRect()
  dot.style.left = `${r.left + spot.x * r.width}px`
  dot.style.top = `${r.top + spot.y * r.height}px`
}

/** Shows the slide and steps of `at` in `stage`. */
export function showAt(stage: Element, at: At) {
  slidesIn(stage).forEach((s, i) => {
    const on = i === at.slide
    s.classList.toggle('on', on)
    s.inert = !on && !stage.classList.contains('overview')
    if (!on) for (const m of s.querySelectorAll<HTMLMediaElement>('video, audio')) m.pause()
    stepsOf(s).forEach((el, n) => el.classList.toggle('shown', !on || n < at.click))
  })
}

export function startShow(stage: HTMLElement, opts: ShowOptions = {}): Show {
  const off = new AbortController(), { signal } = off
  const fromHash = () => { const n = /^#(\d+)$/.exec(location.hash)?.[1]; return n ? { slide: Number(n) - 1, click: 0 } : null }
  let at = (opts.hash && fromHash()) || opts.start || { slide: 0, click: 0 }

  const count = document.createElement('span')
  count.className = 'show-count'
  const button = (label: string, text: string, run: () => void) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.title = b.ariaLabel = label
    b.textContent = text
    b.onclick = () => { run(); b.blur() }
    return b
  }
  const dot = document.createElement('div')
  dot.className = 'show-laser'
  dot.hidden = true
  const onScreen = () => slidesIn(stage)[at.slide]
  const tools = { select: button('选择文字（S）', 'T', () => use('select')), laser: button('激光笔（L）', '●', () => use('laser')) }
  /** Takes up a tool, or puts it down when it is already in hand. */
  const use = (tool: keyof typeof tools | null) => {
    const now = stage.dataset.tool === tool ? null : tool
    if (now) stage.dataset.tool = now
    else delete stage.dataset.tool
    for (const [name, b] of Object.entries(tools)) b.ariaPressed = String(name === now)
    dot.hidden = true
    if (now !== 'select') getSelection()?.removeAllRanges()
  }
  const bar = document.createElement('div')
  bar.className = 'show-bar'
  // One by one: the Workers types declare an append() of their own.
  for (const el of [button('上一页', '‹', () => prev()), count, button('下一页', '›', () => next()), button('总览（O）', '▦', () => overview()), tools.select, tools.laser,
    ...(document.fullscreenEnabled ? [button('全屏（F）', '⛶', () => fullscreen())] : []), ...opts.extra ?? [], ...(opts.onExit ? [button('退出（Esc）', '✕', opts.onExit)] : [])]) bar.appendChild(el)
  stage.classList.add('show')
  stage.appendChild(bar)
  stage.appendChild(dot)
  use(null)

  const clamp = (to: At): At => {
    const slides = slidesIn(stage), slide = Math.max(0, Math.min(to.slide, slides.length - 1))
    return { slide, click: to.slide === slide ? Math.max(0, Math.min(to.click, stepsOf(slides[slide]).length)) : 0 }
  }
  /** The slide on screen. */
  let last = -1
  const apply = () => {
    const now = clamp(at)
    stage.classList.toggle('stepping', now.slide === last)
    last = now.slide
    showAt(stage, now)
    // Only when it differs: the observer below hears this too, and would never stop.
    const text = `${now.slide + 1} / ${slidesIn(stage).length}`
    if (count.textContent !== text) count.textContent = text
  }
  const fit = () => {
    const deck = stage.querySelector<HTMLElement>(':scope > .deck')
    if (!deck) return
    const css = getComputedStyle(deck), w = Number(css.getPropertyValue('--slide-w')), h = Number(css.getPropertyValue('--slide-h'))
    deck.style.setProperty('--slide-scale', String(Math.min(stage.clientWidth / w, stage.clientHeight / h)))
    deck.style.setProperty('--slide-thumb', String(Math.min(280, stage.clientWidth - 40) / w))
  }
  const go = (to: At) => {
    at = clamp(to)
    apply()
    if (opts.hash) try { history.replaceState(history.state, '', `#${at.slide + 1}`) } catch { /* a sandboxed preview */ }
  }
  const move = (to: At) => { const { slide, click } = at; go(to); if (at.slide !== slide || at.click !== click) opts.onMove?.(at) }
  const next = () => {
    const slides = slidesIn(stage)
    if (at.click < stepsOf(slides[at.slide]).length) move({ slide: at.slide, click: at.click + 1 })
    else if (at.slide < slides.length - 1) move({ slide: at.slide + 1, click: 0 })
  }
  // Back to a slide as it was left: all of it out.
  const prev = () => {
    if (at.click > 0) move({ slide: at.slide, click: at.click - 1 })
    else if (at.slide > 0) move({ slide: at.slide - 1, click: Infinity })
  }
  const overview = (on = !stage.classList.contains('overview')) => {
    stage.classList.toggle('overview', on)
    apply()
    if (on) slidesIn(stage)[at.slide]?.scrollIntoView({ block: 'center' })
    else stage.scrollTop = 0
  }
  const fullscreen = () => void (document.fullscreenElement ? document.exitFullscreen() : stage.requestFullscreen()).catch(() => {})

  addEventListener('keydown', e => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || (e.target as Element).closest?.(INTERACTIVE)) return
    const run = {
      ArrowRight: next, ArrowDown: next, PageDown: next, ' ': e.shiftKey ? prev : next, Enter: next, ArrowLeft: prev, ArrowUp: prev, PageUp: prev,
      Home: () => move({ slide: 0, click: 0 }), End: () => move({ slide: slidesIn(stage).length - 1, click: 0 }), f: fullscreen, o: () => overview(), s: () => use('select'), l: () => use('laser'),
      Escape: () => stage.classList.contains('overview') ? overview(false) : stage.dataset.tool ? use(null) : opts.onExit?.(),
    }[e.key.length === 1 ? e.key.toLowerCase() : e.key]
    if (!run) return
    e.preventDefault()
    if (stage.classList.contains('overview') && (e.key === 'Enter' || e.key === ' ')) overview(false)
    else run()
  }, { signal })

  // Before the links and components on the slides, which are only pictures of themselves in the overview.
  stage.addEventListener('click', e => {
    if (!stage.classList.contains('overview') || bar.contains(e.target as Node)) return
    e.preventDefault()
    e.stopPropagation()
    const slide = slidesIn(stage).indexOf((e.target as Element).closest('.slide') as HTMLElement)
    if (slide >= 0) move({ slide, click: 0 })
    overview(false)
  }, { signal, capture: true })
  stage.addEventListener('click', e => {
    if (e.defaultPrevented || stage.dataset.tool === 'select' || (e.target as Element).closest(INTERACTIVE)) return
    next()
  }, { signal })
  let touch: Touch | null = null
  stage.addEventListener('touchstart', e => { touch = e.touches.length === 1 ? e.touches[0] : null }, { signal, passive: true })
  stage.addEventListener('touchend', e => {
    const end = e.changedTouches[0]
    if (!touch || !end || stage.dataset.tool || stage.classList.contains('overview')) return
    const dx = end.clientX - touch.clientX, dy = end.clientY - touch.clientY
    if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) (dx < 0 ? next : prev)()
    touch = null
  }, { signal, passive: true })
  if (opts.hash) addEventListener('hashchange', () => { const to = fromHash(); if (to && to.slide !== at.slide) move(to) }, { signal })

  let idle = 0
  const wake = () => {
    stage.classList.remove('idle')
    clearTimeout(idle)
    if (document.fullscreenElement === stage) idle = setTimeout(() => stage.classList.add('idle'), IDLE_MS) as unknown as number
  }
  stage.addEventListener('pointermove', wake, { signal })
  stage.addEventListener('pointermove', e => { if (stage.dataset.tool === 'laser') pointLaser(dot, onScreen(), spotOn(onScreen(), e)) }, { signal })
  stage.addEventListener('pointerleave', () => { dot.hidden = true }, { signal })
  document.addEventListener('fullscreenchange', wake, { signal })

  // childList only: what fit() and apply() set are attributes.
  const changes = new MutationObserver(() => { fit(); apply() })
  changes.observe(stage, { childList: true, subtree: true })
  const size = new ResizeObserver(fit)
  size.observe(stage)
  fit()
  go(at)
  changes.takeRecords()

  return {
    at: () => at, go, next, prev,
    laser: spot => pointLaser(dot, onScreen(), spot),
    stop() {
      off.abort()
      changes.disconnect()
      size.disconnect()
      clearTimeout(idle)
      bar.remove()
      dot.remove()
      delete stage.dataset.tool
      stage.classList.remove('show', 'overview', 'idle', 'stepping')
    },
  }
}
