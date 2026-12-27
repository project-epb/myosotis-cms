import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ReactFlowProvider } from '@xyflow/react'
import '@/shared/canvas.css'
import './canvas.css'
import { ArrowLeft } from 'lucide-react'
import { canvasLook, lookWords, type CanvasLook } from '@/shared/canvas'
import { SYS, type Props } from '@/shared/model'
import type { PageRoom } from '../../room'
import type { Draft } from '../PageRoute'
import { Source } from '../doc/ComponentPage'
import { HelpButton } from '../doc/SyntaxHelp'
import { Button } from '../primitives'
import { Board } from './Board'
import { useCanvasDoc } from './doc'

/** A canvas page's body (spec: 2026-12-26-canvas-pages): the whiteboard, in the page or over the whole window. */
export default function CanvasPage({ draft, room }: { draft: Draft, room: PageRoom | null }) {
  const data = draft.data!
  const doc = useCanvasDoc(room, data.slots.main ?? '')
  const props = draft.draft.props ?? data.slots.props ?? {}, words = JSON.stringify(props[SYS.canvas] ?? null)
  const look = useMemo(() => canvasLook(JSON.parse(words)), [words])
  const setLook = (next: CanvasLook) => {
    const { [SYS.canvas]: _, ...rest } = props, set = lookWords(next)
    draft.update('props', (set ? { ...rest, [SYS.canvas]: set } : rest) as Props)
    void draft.save()
  }
  const [full, setFull] = useState(false)
  const [source, setSource] = useState(false)
  const place = useRef<HTMLDivElement>(null)
  // One element for both places, moved between them: the canvas goes on as it was. Full screen has to leave the
  // page, since a side panel holding it is a layer of its own.
  const [host] = useState(() => document.createElement('div'))
  useLayoutEffect(() => {
    if (source) return
    host.className = full ? 'fixed inset-0 z-50 bg-paper' : 'h-full'
    host.dataset.myoTree = data.page.id
    ;(full ? document.body : place.current!).appendChild(host)
    if (!full) return
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = overflow }
  }, [full, host, source, data.page.id])
  useLayoutEffect(() => () => { host.remove() }, [host])

  const broken = doc.canvas.problems.length
  if (source && room?.ready) return (
    <div className="px-5 sm:px-10">
      <div className="mb-3 flex flex-wrap items-center gap-3 text-[13px] text-muted">
        <Button size="sm" variant="outline" onClick={() => setSource(false)}><ArrowLeft size={14} /> 返回白板</Button>
        <HelpButton model="canvas" />
        {broken > 0 && <span>无法显示的是第 {doc.canvas.problems.map(p => p.line).join('、')} 行</span>}
      </div>
      <Source room={room} pageId={data.page.id} language="canvas" />
    </div>
  )
  return (
    <>
      {broken > 0 && (
        <div className="px-5 sm:px-10 mb-2 flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
          有 {broken} 行内容无法显示，但都还保留着
          {room?.ready && <button onClick={() => { setFull(false); setSource(true) }} className="text-accent hover:underline">查看源码</button>}
        </div>
      )}
      <div ref={place} className="h-[68dvh] sm:h-[max(28rem,calc(100dvh-13.25rem))] border-y border-line" />
      {createPortal(<ReactFlowProvider><Board doc={doc} look={look} onLook={setLook} full={full} setFull={setFull} onSave={() => void draft.save()} /></ReactFlowProvider>, host)}
    </>
  )
}
