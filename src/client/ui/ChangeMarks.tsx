import { useCallback, useEffect, useRef, useState } from 'react'
import * as Y from 'yjs'
import type { Awareness } from 'y-protocols/awareness'
import { changeRanges } from '@/shared/changeRanges'
import { changedBy, onComponentRemounted, type Who } from '../changes'
import { cx } from './primitives'

// Marks over a rendered body for what others just changed (spec: 2026-12-24-change-marks). Drawn on top, so the
// body's own elements, which are replaced as one block of HTML, stay as they are.

const FRAME_MS = 4000
const FADE_MS = 400
/** More places than this at once: only the first one is named. */
const NAMED = 3

interface Mark {
  key: string
  who: Who
  kind: 'frame' | 'fill'
  /** Read again at every measure: rendering replaces the elements. */
  find(): Element[]
  until: number
}
interface Box { key: string, x: number, y: number, w: number, h: number, color: string, name: string | null, kind: Mark['kind'], leaving: boolean }

/** Content of each included template in rendered HTML, by its instance (`data-myo-from`, shared/include.ts). */
function includedParts(html: string) {
  const parts = new Map<string, string>()
  if (!html.includes('data-myo-from=')) return parts
  const t = document.createElement('template')
  t.innerHTML = html
  for (const el of t.content.querySelectorAll('[data-myo-from]'))
    for (const key of el.getAttribute('data-myo-from')!.split(' ')) parts.set(key, (parts.get(key) ?? '') + el.outerHTML)
  return parts
}

/** Blocks of the body whose source (`data-myo-at`, shared/markdown.ts) a range touches; the innermost ones. */
function blocksAt(root: Element, ranges: { from: number, to: number }[]) {
  const hit = [...root.querySelectorAll('[data-myo-at]')].filter(el => {
    const [start, end] = el.getAttribute('data-myo-at')!.split('-').map(Number)
    return ranges.some(r => r.from === r.to ? start <= r.from && r.from <= end : start < r.to && r.from < end)
  })
  return hit.filter(el => !hit.some(other => other !== el && el.contains(other)))
}

export interface LiveBody { text: Y.Text, awareness: Awareness }

export function ChangeMarks({ root, html, live }: { root: { current: HTMLDivElement | null }, html: string, live?: LiveBody }) {
  const anchor = useRef<HTMLDivElement>(null)
  const marks = useRef(new Map<string, Mark>())
  const [active, setActive] = useState(false)
  const [boxes, setBoxes] = useState<Box[]>([])
  const add = useCallback((m: Mark) => { marks.current.set(m.key, m); setActive(true) }, [])

  // Templates: what an instance renders to is different, and someone else just changed that template.
  const parts = useRef<Map<string, string> | null>(null)
  useEffect(() => {
    const before = parts.current, now = includedParts(html)
    parts.current = now
    if (!before) return
    for (const [key, content] of now) {
      if (!before.has(key) || before.get(key) === content) continue
      const who = changedBy(key.split('.')[0])
      if (who) add({ key, who, kind: 'frame', find: () => [...root.current?.querySelectorAll(`[data-myo-from~="${key}"]`) ?? []], until: Date.now() + FRAME_MS })
    }
  }, [html, root, add])

  useEffect(() => {
    const ids = new WeakMap<Element, number>()
    let n = 0
    return onComponentRemounted((el, who) => {
      if (!root.current?.contains(el)) return
      if (!ids.has(el)) ids.set(el, n++)
      add({ key: `component.${ids.get(el)}`, who, kind: 'frame', find: () => [el], until: Date.now() + FRAME_MS })
    })
  }, [root, add])

  // The body itself: the ranges an agent leaves in the room's awareness for as long as they should show.
  useEffect(() => {
    if (!live) return
    const read = () => {
      for (const [client, state] of live.awareness.getStates()) {
        const user = state.user as { name?: string, color?: string, agent?: boolean } | undefined
        if (!user?.agent || !state.changes) continue
        const find = () => root.current ? blocksAt(root.current, changeRanges(live.text, live.awareness.getStates().get(client)?.changes)) : []
        add({ key: `body.${client}`, who: { name: user.name || '自动程序', color: user.color ?? '' }, kind: 'fill', find, until: Infinity })
      }
      for (const [key, m] of marks.current) {
        const client = /^body\.(\d+)$/.exec(key)?.[1]
        if (client && m.until === Infinity && !live.awareness.getStates().get(Number(client))?.changes) m.until = Date.now() + FADE_MS
      }
    }
    read()
    live.awareness.on('change', read)
    return () => { live.awareness.off('change', read); for (const key of marks.current.keys()) if (key.startsWith('body.')) marks.current.delete(key) }
  }, [live?.text, live?.awareness, root, add])

  // Measured again and again while anything shows: images load, components grow, the body renders anew.
  const seen = useRef(new Map<string, Element[]>())
  useEffect(() => {
    if (!active) return
    const measure = () => {
      const now = Date.now(), origin = anchor.current?.getBoundingClientRect(), out: Box[] = []
      for (const [key, m] of marks.current) if (m.until <= now) { marks.current.delete(key); seen.current.delete(key) }
      if (!marks.current.size) { setBoxes([]); setActive(false); return }
      if (!origin) return
      for (const m of marks.current.values()) {
        let els = m.find()
        // Leaving: the ranges are gone already, the last elements fade.
        if (els.length) seen.current.set(m.key, els); else els = (seen.current.get(m.key) ?? []).filter(el => el.isConnected)
        const rects = els.map(el => el.getBoundingClientRect()).filter(r => r.width && r.height)
        if (!rects.length) continue
        const left = Math.min(...rects.map(r => r.left)), right = Math.max(...rects.map(r => r.right))
        const groups = m.kind === 'fill' ? rects.map(r => ({ top: r.top, bottom: r.bottom })) : [{ top: Math.min(...rects.map(r => r.top)), bottom: Math.max(...rects.map(r => r.bottom)) }]
        groups.forEach((g, i) => out.push({ key: `${m.key}/${i}`, x: left - origin.left, y: g.top - origin.top, w: right - left, h: g.bottom - g.top,
          color: m.who.color, name: m.kind === 'fill' && i ? null : m.who.name, kind: m.kind, leaving: m.until - now <= FADE_MS }))
      }
      if (out.filter(b => b.kind === 'frame').length > NAMED) {
        const first = out.find(b => b.kind === 'frame')
        for (const b of out) if (b.kind === 'frame' && b !== first) b.name = null
      }
      setBoxes(old => JSON.stringify(old) === JSON.stringify(out) ? old : out)
    }
    measure()
    const timer = setInterval(measure, 100)
    return () => clearInterval(timer)
  }, [active])

  return (
    // Absolute without insets: it sits after the body and takes no room.
    <div ref={anchor} aria-hidden className="absolute size-0 pointer-events-none z-[5]">
      {boxes.map(b => (
        <div key={b.key} data-change-mark={b.kind} className={cx('absolute rounded-md transition-opacity duration-300 motion-safe:animate-fade-in', b.leaving && 'opacity-0')}
          style={b.kind === 'frame'
            ? { left: b.x - 6, top: b.y - 4, width: b.w + 12, height: b.h + 8, border: `1px solid ${b.color}80` }
            : { left: b.x - 4, top: b.y - 1, width: b.w + 8, height: b.h + 2, background: `${b.color}24` }}>
          {b.name !== null && <span className="absolute right-1 bottom-full mb-0.5 max-w-48 truncate rounded px-1.5 text-[11px] leading-4 font-sans text-white" style={{ background: b.color }}>{b.name}</span>}
        </div>
      ))}
    </div>
  )
}
