import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { List } from 'lucide-react'
import { Modal, cx } from '../primitives'
import { useInPeek, usePeekId } from '../peek'

interface Heading { el: HTMLElement, level: number, text: string }

// Rail geometry: one tick per heading, TICK px apart. Hovering swells ticks within REACH px of the pointer.
const PAD = 8
const TICK = 10
const REACH = 38

/**
 * Table of contents for a rendered body: a rail of ticks at the right edge on wide screens (hover for the
 * heading, click to jump), a button with the list on narrow ones. Shown for two or more headings written at levels 1–3
 * (class md-h<n>; their tags may be one level down, see shared/markdown).
 */
export function Toc({ root, html, onJump }: { root: React.RefObject<HTMLElement | null>, html: string, onJump?: (el: HTMLElement) => void }) {
  const [headings, setHeadings] = useState<Heading[]>([])
  const [active, setActive] = useState(-1)
  // The rail sits at the window's right edge, where the peek panel goes: none inside it, none beside it.
  const hidden = !!useInPeek() || !!usePeekId()

  useEffect(() => {
    const el = root.current
    if (!el) return
    setHeadings([...el.querySelectorAll<HTMLElement>('.md-h1, .md-h2, .md-h3')]
      .filter(h => !h.closest('.view-embed, details:not([open])'))
      .map(h => ({ el: h, level: Number(h.className.match(/md-h(\d)/)![1]), text: h.textContent?.trim() || '（无标题）' })))
  }, [root, html])

  useEffect(() => {
    if (headings.length < 2) return
    let frame = 0
    const update = () => {
      frame = 0
      const pane = root.current?.closest('[data-scroll-pane]'), from = pane ? pane.getBoundingClientRect().top : 0
      // Current once it is where a jump to it ends.
      const line = from + parseFloat(getComputedStyle(headings[0].el).scrollMarginTop) + 2
      let i = -1
      for (const [n, h] of headings.entries()) {
        // In a tab that is not the one shown it is nowhere.
        if (!h.el.getClientRects().length) continue
        if (h.el.getBoundingClientRect().top <= line) i = n; else break
      }
      setActive(i < 0 ? 0 : i)
    }
    const queue = () => { if (!frame) frame = requestAnimationFrame(update) }
    update()
    // Captured: side by side, the preview scrolls in its own box.
    window.addEventListener('scroll', queue, { passive: true, capture: true })
    window.addEventListener('resize', queue)
    return () => { cancelAnimationFrame(frame); window.removeEventListener('scroll', queue, { capture: true }); window.removeEventListener('resize', queue) }
  }, [headings, root])

  if (headings.length < 2 || hidden) return null
  const jump = (i: number) => {
    let el = headings[i]?.el
    if (!el) return
    // In a tab that is not the one shown: to the tabs.
    while (!el.getClientRects().length && el.parentElement) el = el.parentElement
    if (onJump) onJump(el); else el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  return createPortal(
    <>
      <Rail headings={headings} active={active} jump={jump} />
      <Outline headings={headings} active={active} jump={jump} />
    </>,
    document.body,
  )
}

function Rail({ headings, active, jump }: { headings: Heading[], active: number, jump: (i: number) => void }) {
  const rail = useRef<HTMLElement>(null)
  const preview = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState(-1)
  const [tracking, setTracking] = useState(false)
  // Pointer position stays out of React state: only nearby ticks get style writes, once per frame.
  const state = useRef({ y: 0, frame: 0, changed: new Set<number>() })

  const tick = (i: number) => rail.current?.children[i]?.firstElementChild as HTMLElement | undefined
  const paint = () => {
    const s = state.current
    s.frame = 0
    const el = rail.current
    if (!el) return
    const y = s.y - el.getBoundingClientRect().top + el.scrollTop
    const index = Math.max(0, Math.min(headings.length - 1, Math.floor((y - PAD) / TICK)))
    const near = new Set<number>()
    for (let i = Math.max(0, index - 4); i <= Math.min(headings.length - 1, index + 4); i++) {
      const distance = Math.abs(i - index) * TICK
      if (distance >= REACH) continue
      near.add(i)
      tick(i)?.style.setProperty('--swell', String((1 + Math.cos(Math.PI * distance / REACH)) / 2))
    }
    for (const i of s.changed) if (!near.has(i)) tick(i)?.style.removeProperty('--swell')
    s.changed = near
    setHover(index)
  }
  const queue = () => { if (!state.current.frame) state.current.frame = requestAnimationFrame(paint) }
  const leave = () => {
    cancelAnimationFrame(state.current.frame)
    state.current.frame = 0
    for (const i of state.current.changed) tick(i)?.style.removeProperty('--swell')
    state.current.changed.clear()
    setTracking(false)
    setHover(-1)
  }

  // Keep the current tick inside a rail that scrolls (very long documents).
  useEffect(() => {
    const el = rail.current
    if (!el || tracking || active < 0) return
    const top = PAD + active * TICK
    if (top < el.scrollTop + PAD) el.scrollTop = top - PAD
    else if (top + TICK > el.scrollTop + el.clientHeight - PAD) el.scrollTop = top + TICK + PAD - el.clientHeight
  }, [active, tracking])

  // Preview sits left of the rail, vertically centred on the hovered tick and kept on screen.
  const previewTop = (() => {
    const el = rail.current
    if (hover < 0 || !el) return 0
    const center = el.getBoundingClientRect().top + PAD + hover * TICK + TICK / 2 - el.scrollTop
    const h = preview.current?.offsetHeight ?? 32
    return Math.max(8, Math.min(window.innerHeight - h - 8, center - h / 2))
  })()

  return (
    <>
      <nav ref={rail} aria-label="目录" data-tracking={tracking || undefined}
        className="toc-rail fixed right-0 top-1/2 -translate-y-1/2 z-20 hidden lg:flex flex-col max-h-[60vh]"
        onPointerEnter={e => { if (e.pointerType === 'touch') return; setTracking(true); state.current.y = e.clientY; queue() }}
        onPointerMove={e => { state.current.y = e.clientY; queue() }}
        onPointerLeave={leave}>
        {headings.map((h, i) => (
          <button key={i} type="button" className="toc-tick" data-level={h.level} data-hovered={hover === i || undefined}
            aria-label={h.text} aria-current={i === active ? 'location' : undefined} onClick={() => jump(i)}>
            <span />
          </button>
        ))}
      </nav>
      <div ref={preview} aria-hidden className={cx('toc-preview hidden lg:block', tracking && hover >= 0 && 'toc-preview-open')} style={{ top: previewTop }}>
        {hover >= 0 && headings[hover]?.text}
      </div>
    </>
  )
}

function Outline({ headings, active, jump }: { headings: Heading[], active: number, jump: (i: number) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" aria-label="目录" onClick={() => setOpen(true)}
        className="lg:hidden fixed right-4 bottom-4 z-20 size-10 rounded-full border border-line bg-surface shadow-md flex items-center justify-center text-ink-soft">
        <List size={18} />
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="目录">
        <ol className="px-2 pb-3 max-h-[70vh] overflow-y-auto">
          {headings.map((h, i) => (
            <li key={i}>
              <button type="button" onClick={() => { setOpen(false); jump(i) }}
                className={cx('w-full text-left rounded-md px-3 py-2 text-sm truncate', i === active ? 'bg-sunken text-ink' : 'text-ink-soft hover:bg-sunken/60')}
                style={{ paddingLeft: 12 + (h.level - 1) * 14 }}>
                {h.text}
              </button>
            </li>
          ))}
        </ol>
      </Modal>
    </>
  )
}
