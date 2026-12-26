import { memo, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Handle, NodeResizer, Position, useViewportStore, type Node, type NodeProps } from '@xyflow/react'
import { ExternalLink, FileX2, Link2 } from 'lucide-react'
import { canvasColor, canvasTarget, type CanvasNode, type FileNode, type GroupNode, type LinkNode, type TextNode } from '@/shared/canvas'
import { cropPosition, fileUrl, refUrl } from '@/shared/model'
import { usePageCard } from '../../pageCards'
import { useNode } from '../../store'
import { EmbeddedView } from '../collection/EmbeddedView'
import { ModelSuffix, NodeIcon } from '../doc/PageMedia'
import { Markdown } from '../Markdown'
import { cx } from '../primitives'
import { useBoard, useSlowText } from './boardApi'
import NoteEditor from './NoteEditor'

export type CardNode = Node<{ item: CanvasNode, writing: boolean, canWrite: boolean }, 'card'>

/** Smallest sizes a card can be given by hand. */
const MIN = { text: [80, 40], file: [100, 60], link: [120, 50], group: [120, 80] } as const
const SIDES = [Position.Top, Position.Right, Position.Bottom, Position.Left]
/** Space around a note's text, top and bottom together, with the card's border. */
const NOTE_ROOM = 22

/** Any item that is not a line. React Flow gives it the item's place and size; it fills them. */
export const Card = memo(function Card({ data: { item, writing, canWrite }, selected }: NodeProps<CardNode>) {
  const color = canvasColor(item.color)
  const image = item.type === 'file' && canvasTarget(item.file)?.kind === 'file'
  const [minWidth, minHeight] = MIN[item.type]
  return (
    <>
      <div style={color ? { '--c': color } as CSSProperties : undefined}
        className={cx('canvas-card', `canvas-${item.type}`, image && 'canvas-photo', color && 'canvas-tinted', selected && 'canvas-selected')}>
        {item.type === 'text' ? <Note item={item} writing={writing} />
          : item.type === 'group' ? <Group item={item} writing={writing} />
          : item.type === 'link' ? <LinkCard item={item} />
          : <FileCard item={item} active={selected || !canWrite} canWrite={canWrite} />}
      </div>
      {canWrite && selected && !writing && <Resizer smallest={Math.min(item.width, item.height)} minWidth={minWidth} minHeight={minHeight} keepAspectRatio={image} />}
      {/* Always there: React Flow draws no line to a card without them. */}
      {SIDES.map(side => <Handle key={side} id={side} type="source" position={side} className="canvas-pin" />)}
    </>
  )
})

/** Corners keep their size however far the canvas is zoomed out, so on a card grown tiny they would hide it. */
function Resizer({ smallest, ...size }: { smallest: number, minWidth: number, minHeight: number, keepAspectRatio: boolean }) {
  const room = useViewportStore(s => smallest * s.transform[2] > 36)
  return room && <NodeResizer {...size} lineClassName="canvas-resize-line" handleClassName="canvas-resize-corner" />
}

function Note({ item, writing }: { item: TextNode, writing: boolean }) {
  if (writing) return <NoteEditor item={item} room={NOTE_ROOM} />
  return item.text.trim() ? <Markdown md={item.text} className="canvas-note-text h-full overflow-hidden" /> : <div className="canvas-note-text text-muted">空便签</div>
}

function Group({ item, writing }: { item: GroupNode, writing: boolean }) {
  if (writing) return <GroupName item={item} />
  return item.label ? <div className="canvas-group-name" data-name>{item.label}</div> : null
}

function GroupName({ item }: { item: GroupNode }) {
  const board = useBoard()
  const field = useSlowText(item.label ?? '', label => board.edit({ patch: [[item.id, { label: label.trim() || undefined }]] }, `name:${item.id}`))
  return (
    <input {...field} autoFocus placeholder="分组名称" aria-label="分组名称" onFocus={e => e.target.select()}
      onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) board.write(null) }}
      className="canvas-group-name nodrag nopan w-56 outline-none ring-2 ring-accent placeholder:text-muted" />
  )
}

function FileCard({ item, active, canWrite }: { item: FileNode, active: boolean, canWrite: boolean }) {
  const target = canvasTarget(item.file)
  if (!target) return <Gone text="找不到这个文件" detail={item.file} />
  if (target.kind === 'page') return <PageCard id={target.id} item={item} canWrite={canWrite} />
  if (target.kind === 'file') return <Photo id={target.id} width={item.width} />
  return <ViewCard id={target.id} active={active} />
}

function ViewCard({ id, active }: { id: string, active: boolean }) {
  const [gone, setGone] = useState(false)
  if (gone) return <Gone text="不存在或无权查看" />
  return (
    <div className={cx('canvas-view h-full overflow-auto scroll-thin', active && 'nowheel')}>
      {/* The first press picks the card up; its links work once it is selected. */}
      <div className={cx(!active && 'pointer-events-none')}><EmbeddedView viewId={id} onGone={() => setGone(true)} /></div>
    </div>
  )
}

function PageCard({ id, item, canWrite }: { id: string, item: FileNode, canWrite: boolean }) {
  const board = useBoard()
  const node = useNode(id)
  const { image: ref, imagePosition, face, text } = usePageCard(node ? id : null) ?? {}
  if (node === null) return <Gone text="不存在或无权查看" />
  if (!node) return <div className="p-3 text-sm text-muted">…</div>
  const image = ref && item.height >= 120 ? refUrl(ref, f => fileUrl(f, item.width > 500 ? 1600 : 800)) : null
  const body = (
    <>
      {image && <span className="flex-1 min-h-0 rounded-[3px] overflow-hidden bg-sunken [container-type:size]"><img src={image} alt="" draggable={false} className="block w-full h-full object-cover" style={{ objectPosition: cropPosition('card', imagePosition, face) }} /></span>}
      <span className={cx('min-w-0 flex gap-2', image ? 'px-1 pt-2 pb-0.5' : 'px-2 py-1.5 min-h-0', !image && !text && 'items-center flex-1')}>
        <NodeIcon node={node} size={image || !text ? 18 : 20} className="mt-px" />
        <span className="min-w-0 flex-1 flex flex-col">
          <span className="flex text-[15px] leading-snug font-medium text-ink"><span className="truncate">{node.title || '未命名'}</span><ModelSuffix node={node} /></span>
          {text && item.height >= 80 && <span className={cx('mt-0.5 text-[12.5px] leading-[1.5] text-muted overflow-hidden', image ? 'line-clamp-2' : 'line-clamp-4')}>{text}</span>}
        </span>
      </span>
    </>
  )
  const box = cx('canvas-page h-full flex flex-col', image && 'canvas-page-cover')
  // Where nothing can be moved a plain click opens the page; otherwise a click selects the card and two open it.
  return canWrite
    ? <div className={box} title="双击打开页面">{body}</div>
    : <Link to={`/p/${id}`} onClick={e => board.openPage(id, e)} className={box}>{body}</Link>
}

function Photo({ id, width }: { id: string, width: number }) {
  const [broken, setBroken] = useState(false)
  if (broken) return <Gone text="找不到这张图片" />
  return <img src={fileUrl(id, width > 500 ? 1600 : 800)} alt="" draggable={false} onError={() => setBroken(true)} className="w-full h-full object-cover rounded-[2px] bg-sunken" />
}

function LinkCard({ item }: { item: LinkNode }) {
  const web = /^https?:\/\//i.test(item.url)
  const host = web && URL.canParse(item.url) ? new URL(item.url).hostname : item.url
  return (
    <div className="h-full flex items-center gap-2.5 px-3">
      <Link2 size={16} className="shrink-0 text-muted" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] text-ink">{host}</span>
        {host !== item.url && <span className="block truncate text-[12px] text-muted">{item.url}</span>}
      </span>
      {web && <a href={item.url} target="_blank" rel="noopener noreferrer" title="打开网址" aria-label="打开网址" className="nodrag shrink-0 p-1 rounded text-muted hover:text-ink hover:bg-sunken"><ExternalLink size={14} /></a>}
    </div>
  )
}

function Gone({ text, detail }: { text: ReactNode, detail?: string }) {
  return (
    <div className="canvas-gone h-full flex flex-col items-center justify-center gap-1 px-3 text-center text-[13px] text-muted">
      <span className="flex items-center gap-1.5"><FileX2 size={14} className="shrink-0" />{text}</span>
      {detail && <span className="max-w-full truncate text-[12px] opacity-80" title={detail}>{detail}</span>}
    </div>
  )
}
