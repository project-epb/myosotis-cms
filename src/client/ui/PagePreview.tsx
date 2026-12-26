import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation } from 'react-router'
import { fileUrl, objectPosition, refUrl } from '@/shared/model'
import type { PageCard } from '../api'
import { readCard } from '../pageCards'
import { nodeOf, useNode } from '../store'
import { ModelSuffix, NodeIcon } from './doc/PageMedia'
import { usePageLink } from './peek'
import { cx, usePresence } from './primitives'

/** Mentions in bodies (shared/markdown.ts) and in text properties. */
const MENTION = 'a[data-page-id]'
/** How long the pointer rests on a mention before its page is asked for, and before the card shows. */
const READ_MS = 100, OPEN_MS = 350
/** Time to get from the mention to the card. */
const CLOSE_MS = 200
/** Between the mention and the card, and between the card and the window's edge. */
const GAP = 6, MARGIN = 8

interface Shown { id: string, anchor: Element, /** The line of the mention that was pointed at. */ line: DOMRect, card: PageCard }

/**
 * What page a mention leads to, in a card beside it, while the pointer rests or the keyboard focus is on it. Listens on
 * the document, so it covers every place that shows mentions. Not on touch, where a tap opens the page.
 */
export function PagePreview() {
  const [shown, setShown] = useState<Shown | null>(null)
  const now = useRef(shown)
  now.current = shown
  const box = useRef<HTMLDivElement>(null)
  const dismiss = useRef(() => {})

  useEffect(() => {
    /** The mention, or the card, that the pointer or focus is on. Outlives a dismissal: the card is back only after leaving. */
    let over: Element | null = null
    let opening: ReturnType<typeof setTimeout> | undefined, closing: ReturnType<typeof setTimeout> | undefined
    /** Tells a read that is no longer waited for. */
    let turn = 0
    const cancel = () => { clearTimeout(opening); clearTimeout(closing); turn++ }
    const closeSoon = () => { closing = setTimeout(() => setShown(null), CLOSE_MS) }

    const enter = (a: HTMLElement, y?: number) => {
      if (a === over) return
      cancel()
      over = a
      if (now.current?.anchor === a) return
      closeSoon()
      const id = a.dataset.pageId!, mine = turn
      // Gone or not visible: nothing to ask for.
      if (nodeOf(id) === null) return
      opening = setTimeout(() => {
        const read = readCard(id).catch(() => null)
        opening = setTimeout(() => void read.then(card => {
          if (!card || !nodeOf(id) || mine !== turn || !a.isConnected) return
          const lines = [...a.getClientRects()]
          const line = lines.find(l => y !== undefined && y >= l.top && y <= l.bottom) ?? lines[0]
          if (line) { clearTimeout(closing); setShown({ id, anchor: a, line, card }) }
        }), OPEN_MS - READ_MS)
      }, READ_MS)
    }
    const leave = () => {
      if (!over) return
      cancel()
      over = null
      closeSoon()
    }
    dismiss.current = () => { cancel(); setShown(null) }

    const hovers = window.matchMedia('(hover: hover)')
    const mentionAt = (t: EventTarget | null) => (t as Element | null)?.closest?.<HTMLElement>(MENTION) ?? null
    const onOver = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || !hovers.matches) return
      if (box.current?.contains(e.target as Node)) { cancel(); over = box.current; return }
      const a = mentionAt(e.target)
      if (a) enter(a, e.clientY)
      else leave()
    }
    const onFocus = (e: FocusEvent) => {
      const a = mentionAt(e.target)
      if (a && hovers.matches && a.matches(':focus-visible')) enter(a)
    }
    const onKey = (e: KeyboardEvent) => { if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) dismiss.current() }
    const onPress = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) dismiss.current() }
    // Focusing a mention may scroll it into view: only a card already there goes.
    const onScroll = () => { if (now.current) dismiss.current() }
    document.addEventListener('pointerover', onOver)
    document.documentElement.addEventListener('pointerleave', leave)
    document.addEventListener('focusin', onFocus)
    document.addEventListener('focusout', leave)
    document.addEventListener('pointerdown', onPress, true)
    // On the window, after everyone's handlers on the document: an Escape that closes the card must still find it as a
    // layer, or it would close the peek under it as well (useEscape).
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      cancel()
      document.removeEventListener('pointerover', onOver)
      document.documentElement.removeEventListener('pointerleave', leave)
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('focusout', leave)
      document.removeEventListener('pointerdown', onPress, true)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [])
  const { pathname, search } = useLocation()
  useEffect(() => dismiss.current(), [pathname, search])

  const { shown: visible, closing, content } = usePresence(!!shown, shown && <Preview key={shown.id} {...shown} />)
  const [place, setPlace] = useState<{ left: number, top: number } | null>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!shown || !el) return
    const { line } = shown, w = el.offsetWidth, h = el.offsetHeight
    const below = line.bottom + GAP, above = line.top - GAP - h
    setPlace({
      left: Math.max(MARGIN, Math.min(line.left, innerWidth - w - MARGIN)),
      top: below + h <= innerHeight - MARGIN || above < MARGIN ? below : above,
    })
  }, [shown])
  if (!visible) return null
  // Above peeks and popovers, whose text may mention pages too; portaled last, so also above those at the same level.
  return createPortal(
    <div ref={box} data-layer
      className={cx('fixed z-[60] w-[300px] overflow-hidden rounded-lg border border-line bg-surface shadow-xl shadow-black/5', closing ? 'pointer-events-none motion-safe:animate-drop-out' : 'motion-safe:animate-drop-in')}
      style={place ?? { left: 0, top: 0, opacity: 0 }}>
      {content}
    </div>,
    document.body,
  )
}

function Preview({ id, card: { image, imagePosition, text } }: Shown) {
  const node = useNode(id)
  const pageLink = usePageLink()
  if (!node) return null
  return (
    <a href={`/p/${id}`} onClick={e => pageLink(id).onClick(e)} tabIndex={-1} className="block">
      {/* Wide pictures fit nearly whole; a tall one shows its upper part, where a standing figure has its face. */}
      {image && <img src={refUrl(image, f => fileUrl(f, 800))} alt="" className="block w-full h-[190px] object-cover object-top bg-sunken" style={imagePosition === null ? undefined : { objectPosition: objectPosition(imagePosition) }} />}
      <span className="flex gap-2 px-3 py-2.5">
        <NodeIcon node={node} size={18} className="mt-px" />
        <span className="min-w-0 flex-1">
          <span className="flex text-[15px] leading-snug font-medium text-ink"><span className="truncate">{node.title || '未命名'}</span><ModelSuffix node={node} /></span>
          {text && <span className={cx('mt-1 text-[13px] leading-[1.6] text-ink-soft break-words', image ? 'line-clamp-3' : 'line-clamp-5')}>{text}</span>}
        </span>
      </span>
    </a>
  )
}
