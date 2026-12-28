import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router'
import { ChevronLeft, ChevronRight, Pointer, Presentation, RotateCcw } from 'lucide-react'
import type { PageProperties } from '@/shared/page-properties'
import { printRule } from '@/shared/slide-render'
import { pointLaser, spotOn, startShow, stepsOf, type At, type Show, type Spot } from '@/shared/slide-show'
import { Button } from '../primitives'
import { DeckBody, DeckStyles, SlideFrame, useDeck, type DeckView } from './deck'

/** `?show` is the show, `?show=presenter` the presenter's window; the slide is in the hash. */
export const SHOW_PARAM = 'show'

type Message = { at: At } | { laser: Spot | null } | 'hello'

/** The other windows of this browser showing the same page. */
function useChannel(pageId: string, onMessage: (m: Message) => void) {
  const channel = useRef<BroadcastChannel | null>(null)
  const heard = useRef(onMessage)
  heard.current = onMessage
  useEffect(() => {
    const c = channel.current = new BroadcastChannel(`myo-slides:${pageId}`)
    c.onmessage = e => heard.current(e.data as Message)
    c.postMessage('hello' satisfies Message)
    return () => { channel.current = null; c.close() }
  }, [pageId])
  return useCallback((m: Message) => channel.current?.postMessage(m), [])
}

export function SlideShow({ md, pageId, properties, presenter }: { md: string, pageId: string, properties?: PageProperties, presenter: boolean }) {
  const view = useDeck(md, pageId, properties)
  useEffect(() => {
    // Keys go to the show, not to the editor under it.
    (document.activeElement as HTMLElement | null)?.blur()
  }, [])
  return createPortal(<div data-myo-tree={pageId}>{!view ? <div className="fixed inset-0 z-60 bg-[#111]" /> : presenter ? <Presenter view={view} /> : <Stage view={view} />}</div>, document.body)
}

function Stage({ view }: { view: DeckView }) {
  const stage = useRef<HTMLDivElement>(null)
  const show = useRef<Show | null>(null)
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const send = useChannel(view.pageId, m => {
    if (m === 'hello') { if (show.current) send({ at: show.current.at() }) }
    else if ('laser' in m) show.current?.laser(m.laser)
    else show.current?.go(m.at)
  })
  const exit = useRef(() => {})
  exit.current = () => {
    const params = new URLSearchParams(search)
    params.delete(SHOW_PARAM)
    if (document.fullscreenElement) void document.exitFullscreen()
    navigate({ pathname, search: params.toString() }, { replace: true })
  }
  useEffect(() => {
    const s = show.current = startShow(stage.current!, { hash: true, onMove: at => send({ at }), onExit: () => exit.current() })
    return () => { show.current = null; s.stop() }
  }, [send])
  return (
    <>
      <DeckStyles view={view} />
      <style>{`${printRule(view.deck)}@media print{#root{display:none}}`}</style>
      <div ref={stage} className="show"><DeckBody view={view} slides={view.shown} /></div>
    </>
  )
}

function useClock() {
  const [from, setFrom] = useState(Date.now), [now, setNow] = useState(Date.now)
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  const s = Math.max(0, Math.floor((now - from) / 1000))
  return { text: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, reset: () => { setFrom(Date.now()); setNow(Date.now()) } }
}

function Presenter({ view }: { view: DeckView }) {
  const [at, setAt] = useState<At>(() => ({ slide: Math.max(0, Number(/^#(\d+)$/.exec(location.hash)?.[1] ?? 1) - 1), click: 0 }))
  const current = useRef<HTMLDivElement>(null)
  const clock = useClock()
  const last = view.shown.length - 1, slide = Math.min(at.slide, last)
  const s = view.shown[slide], next = view.shown[slide + 1]
  // It asks where the show is, and has nothing to tell: a show opened later starts from its own address.
  const send = useChannel(view.pageId, m => { if (m !== 'hello' && 'at' in m) setAt(m.at) })
  const steps = () => stepsOf(current.current?.querySelector('.slide') ?? undefined)
  const mark = () => steps().forEach((el, n) => el.classList.toggle('shown', n < at.click))
  useEffect(mark)
  const move = (to: At) => { setAt(to); send({ at: to }); history.replaceState(history.state, '', `#${to.slide + 1}`) }
  const forth = () => { if (at.click < steps().length) move({ slide, click: at.click + 1 }); else if (slide < last) move({ slide: slide + 1, click: 0 }) }
  const back = () => { if (at.click > 0) move({ slide, click: at.click - 1 }); else if (slide > 0) move({ slide: slide - 1, click: 0 }) }
  const [laser, setLaser] = useState(false)
  const dot = useRef<HTMLDivElement>(null)
  /** The dot here and in the show, at the same place on the slide. */
  const point = (spot: Spot | null) => { pointLaser(dot.current!, current.current?.querySelector('.slide'), spot); send({ laser: spot }) }
  const toggleLaser = () => { if (laser) point(null); setLaser(!laser) }
  const keys = useRef((_: KeyboardEvent) => {})
  keys.current = e => {
    if (e.metaKey || e.ctrlKey || e.altKey || (e.target as Element).closest?.('button, a, input')) return
    const run = { ArrowRight: forth, ArrowDown: forth, PageDown: forth, ' ': forth, Enter: forth, ArrowLeft: back, ArrowUp: back, PageUp: back, l: toggleLaser, L: toggleLaser, ...(laser ? { Escape: toggleLaser } : {}) }[e.key]
    if (run) { e.preventDefault(); run() }
  }
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])
  if (!s) return <div className="fixed inset-0 z-60 grid place-items-center bg-paper text-sm text-muted">还没有可以放映的页</div>
  return (
    <div className="fixed inset-0 z-60 grid grid-cols-[3fr_2fr] grid-rows-[1fr_auto] gap-4 overflow-hidden bg-paper p-4">
      <DeckStyles view={view} />
      <div ref={current} className={`min-w-0 self-start presenter-current ${laser ? 'presenter-laser' : ''}`}
        onPointerMove={laser ? e => point(spotOn(current.current?.querySelector('.slide'), e)) : undefined} onPointerLeave={laser ? () => point(null) : undefined}><SlideFrame key={s.index} view={view} slide={s} onRender={mark} className="rounded-md border border-line" /></div>
      <div ref={dot} className="show-laser" hidden />
      <div className="flex min-h-0 min-w-0 flex-col gap-4">
        <div className="shrink-0">
          <div className="mb-1 text-xs text-muted">{next ? '下一页' : '最后一页'}</div>
          {next && <div inert className="w-3/4"><SlideFrame key={next.index} view={view} slide={next} className="rounded-md border border-line" /></div>}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap text-lg leading-relaxed text-ink">{s.slide.note ?? <span className="text-sm text-muted">这一页没有备注</span>}</div>
      </div>
      <div className="col-span-2 flex items-center gap-2 text-sm">
        <Button size="sm" onClick={back} title="上一页"><ChevronLeft size={16} /></Button>
        <span className="tabular-nums">{slide + 1} / {view.shown.length}</span>
        <Button size="sm" onClick={forth} title="下一页"><ChevronRight size={16} /></Button>
        <Button size="sm" onClick={toggleLaser} aria-pressed={laser} title="激光笔（L）：在左边的幻灯片上移动，红点出现在放映窗口" className={laser ? 'bg-sunken text-danger' : ''}><Pointer size={14} /> 激光笔</Button>
        <span className="ml-4 text-xl tabular-nums">{clock.text}</span>
        <Button size="sm" onClick={clock.reset} title="重新计时"><RotateCcw size={14} /></Button>
        <Button size="sm" className="ml-auto" onClick={() => window.open(`${location.pathname}?${SHOW_PARAM}=1#${slide + 1}`, '_blank')}><Presentation size={14} /> 打开放映窗口</Button>
      </div>
    </div>
  )
}
