import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useViewportStore } from '@xyflow/react'
import { ArrowUpRight, Ban, FileText, FolderInput, Frame, ImagePlus, Maximize2, Minimize2, Minus, Palette, Pencil, Plus, Redo2, Scan, Spline, StickyNote, Table2, Trash2, Undo2, X } from 'lucide-react'
import type { CanvasEdge, CanvasNode } from '@/shared/canvas'
import { Button, Spinner, cx, useOnce } from '../primitives'
import { cssColor, useBoard, useSlowText } from './boardApi'
import type { Box, Point } from './geometry'

const PANEL = 'rounded-xl border border-line bg-surface shadow-lg shadow-black/5'

// ---- fixed bars ----

/** Along the bottom: what can be put on the canvas, and undo. */
export function AddBar({ coarse, onNote, onPage, onView, onImage, onGroup, undo, redo }: {
  coarse: boolean, onNote: () => void, onPage: () => void, onView: () => void, onImage: () => void, onGroup: () => void, undo?: () => void, redo?: () => void
}) {
  const tool = (Icon: typeof StickyNote, label: string, title: string, onClick: () => void) => (
    <button type="button" title={title} onClick={onClick}
      className={cx('flex items-center rounded-lg text-ink-soft hover:bg-sunken hover:text-ink transition-colors', coarse ? 'flex-col justify-center gap-0.5 w-11 h-11 text-[10px]' : 'gap-1.5 h-8 px-2.5 text-[13px]')}>
      <Icon size={coarse ? 18 : 15} strokeWidth={1.75} />{label}
    </button>
  )
  const step = (Icon: typeof Undo2, label: string, act?: () => void) => (
    <button type="button" title={label} aria-label={label} disabled={!act} onClick={act}
      className={cx('flex items-center justify-center rounded-lg text-ink-soft hover:bg-sunken hover:text-ink disabled:opacity-30 disabled:pointer-events-none', coarse ? 'w-9 h-11' : 'size-8')}><Icon size={coarse ? 18 : 15} strokeWidth={1.75} /></button>
  )
  return (
    <div className="absolute z-10 inset-x-0 bottom-4 max-sm:bottom-2.5 flex justify-center pointer-events-none">
      <div role="toolbar" aria-label="白板工具" className={cx(PANEL, 'pointer-events-auto flex items-center p-1')}>
        {tool(StickyNote, '便签', '放一张便签（也可以双击空白处）', onNote)}
        {tool(FileText, '页面', '放一个页面', onPage)}
        {tool(Table2, '视图', '放一个集合的视图', onView)}
        {tool(ImagePlus, '图片', '放一张图片', onImage)}
        {tool(Frame, '分组', '画一个分组，把选中的卡片圈进去', onGroup)}
        <span className="w-px h-5 bg-line mx-1" />
        {step(Undo2, '撤销', undo)}
        {step(Redo2, '重做', redo)}
      </div>
    </div>
  )
}

export function ViewBar({ coarse, full, onFull, onFit, onZoom }: { coarse: boolean, full: boolean, onFull: () => void, onFit: () => void, onZoom: (by: 1 | -1) => void }) {
  const button = (label: string, onClick: () => void, icon: ReactNode) =>
    <button type="button" title={label} aria-label={label} onClick={onClick} className={cx('flex items-center justify-center rounded-lg text-ink-soft hover:bg-sunken hover:text-ink', coarse ? 'size-10' : 'size-7')}>{icon}</button>
  return (
    <div className={cx(PANEL, 'absolute z-10 right-3 top-3 flex items-center p-0.5')}>
      {!coarse && button('缩小', () => onZoom(-1), <Minus size={15} />)}
      {!coarse && button('放大', () => onZoom(1), <Plus size={15} />)}
      {button('看到全部', onFit, <Scan size={15} />)}
      {button(full ? '退出全屏' : '全屏', onFull, full ? <Minimize2 size={14} /> : <Maximize2 size={14} />)}
    </div>
  )
}

export function LinkBanner({ onCancel }: { onCancel: () => void }) {
  return (
    <div className="absolute z-20 inset-x-3 top-3 flex justify-center max-sm:justify-start pointer-events-none">
      <div className={cx(PANEL, 'pointer-events-auto flex items-center gap-2 pl-3.5 pr-1.5 py-1.5 text-[13px] text-ink')}>
        <Spline size={15} className="text-accent" />点一下要连到的卡片
        <Button size="sm" onClick={onCancel}>取消</Button>
      </div>
    </div>
  )
}

export function EmptyHint({ coarse, onImport }: { coarse: boolean, onImport: (f: File) => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null)
  const [read, busy] = useOnce(onImport)
  return (
    <div className="absolute inset-0 pb-12 flex flex-col items-center justify-center gap-3 text-center pointer-events-none">
      <p className="text-[15px] text-ink-soft">{coarse ? '用下面的按钮，放上第一张便签或页面' : '双击空白处写便签，或用下面的按钮放页面和图片'}</p>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()} className="pointer-events-auto bg-surface">{busy ? <Spinner /> : <FolderInput size={14} />} 导入 .canvas 文件</Button>
      {/* No `accept`: phones know no type for .canvas and would grey the files out. */}
      <input ref={input} type="file" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void read(f) }} />
    </div>
  )
}

// ---- beside what is selected ----

/**
 * Above the box, below it when there is no room, always whole within the canvas; on a touch screen along its top edge.
 * Transparent, not hidden, until measured: a hidden field would not take the focus.
 */
function Beside({ box, docked, children }: { box: Box, docked: boolean, children: ReactNode }) {
  const [x, y, zoom] = useViewportStore(s => s.transform), width = useViewportStore(s => s.width), height = useViewportStore(s => s.height)
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ w: number, h: number } | null>(null)
  useLayoutEffect(() => {
    const el = ref.current!, measure = () => setSize({ w: el.offsetWidth, h: el.offsetHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const { w, h } = size ?? { w: 0, h: 0 }
  const above = y + box.y * zoom - h - 14, below = y + (box.y + box.height) * zoom + 14
  const left = Math.max(8, Math.min(width - w - 8, x + (box.x + box.width / 2) * zoom - w / 2))
  const fits = above >= 8 ? above : below + h <= height - 70 ? below : 8
  // The view's own buttons keep their corner.
  const top = fits < 52 && left + w > width - 150 ? 56 : fits
  return <div ref={ref} className={cx(PANEL, 'absolute z-10 w-max', docked && 'left-3 top-3 max-w-[calc(100%-7.5rem)]')} style={docked ? undefined : { left, top, opacity: size ? undefined : 0 }}>{children}</div>
}

const COLORS = [['1', '红'], ['2', '橙'], ['3', '黄'], ['4', '绿'], ['5', '青'], ['6', '紫']] as const
function Swatches({ value, onPick }: { value: string | undefined, onPick: (c: string | undefined) => void }) {
  const button = (label: string, on: boolean, pick: string | undefined, inner: ReactNode) => (
    <button key={label} type="button" title={label} aria-label={label} aria-pressed={on} onClick={() => onPick(pick)}
      className={cx('flex items-center justify-center size-7 pointer-coarse:size-8 rounded-full', on ? 'ring-2 ring-accent ring-inset' : 'hover:bg-sunken')}>{inner}</button>
  )
  return (
    <div className="flex items-center">
      {button('默认颜色', !value, undefined, <Ban size={16} className="text-muted" />)}
      {COLORS.map(([c, name]) => button(name, value === c, c, <span className="size-4 rounded-full" style={{ background: cssColor(c) }} />))}
    </div>
  )
}

export function CardBar({ box, docked, cards, lines, onPaint, onRemove, onGroup, onLink, onWrite, onOpen }: {
  box: Box, docked: boolean, cards: CanvasNode[], lines: number
  onPaint: (c: string | undefined) => void, onRemove: () => void, onGroup?: () => void, onLink?: () => void, onWrite?: () => void, onOpen?: (e: React.MouseEvent) => void
}) {
  const [coloring, setColoring] = useState(false)
  const only = cards.length === 1 ? cards[0] : null
  // A group's name stands above it.
  const at = only?.type === 'group' && only.label ? { ...box, y: box.y - 30, height: box.height + 30 } : box
  const button = (Icon: typeof Pencil, label: string, onClick: (e: React.MouseEvent) => void, danger?: boolean) => (
    <button type="button" onClick={onClick} title={label} aria-label={label}
      className={cx('flex items-center gap-1 h-7 pointer-coarse:h-9 px-2 rounded-lg text-[13px] whitespace-nowrap', danger ? 'text-danger hover:bg-sunken' : 'text-ink-soft hover:bg-sunken hover:text-ink')}>
      <Icon size={14} />{!danger && label}
    </button>
  )
  return (
    <Beside box={at} docked={docked}>
      <div className="flex flex-wrap items-center p-1">
        {coloring
          ? <><Swatches value={only?.color} onPick={onPaint} /><button type="button" title="收起" aria-label="收起" onClick={() => setColoring(false)} className="size-7 ml-1 flex items-center justify-center rounded-lg text-muted hover:bg-sunken hover:text-ink"><X size={14} /></button></>
          : <>
              {!only && <span className="px-2 text-[13px] text-muted">{cards.length + lines} 项</span>}
              {onOpen && button(ArrowUpRight, '打开', onOpen)}
              {onWrite && button(Pencil, only?.type === 'group' ? '改名' : '编辑', onWrite)}
              {button(Palette, '颜色', () => setColoring(true))}
              {onLink && button(Spline, '连线', onLink)}
              {onGroup && button(Frame, '分组', onGroup)}
              {button(Trash2, '删除', onRemove, true)}
            </>}
      </div>
    </Beside>
  )
}

/** A line's words and color. */
export function LinePanel({ item, at, docked, focus, onPaint, onRemove }: { item: CanvasEdge, at: Point, docked: boolean, focus: boolean, onPaint: (c: string | undefined) => void, onRemove: () => void }) {
  const board = useBoard()
  const field = useSlowText(item.label ?? '', label => board.edit({ patch: [[item.id, { label: label.trim() || undefined }]] }, `line:${item.id}`))
  return (
    <Beside box={{ x: at.x, y: at.y - 12, width: 0, height: 24 }} docked={docked}>
      <div className="p-1 w-64 max-w-full">
        <input {...field} autoFocus={focus} placeholder="写上关系，比如：兄妹" aria-label="连线上的文字" enterKeyHint="done"
          onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur() }}
          className="w-full h-8 px-2.5 rounded-lg bg-sunken text-[14px] pointer-coarse:text-[16px] text-ink outline-none placeholder:text-muted" />
        <div className="mt-1 flex items-center justify-between">
          <Swatches value={item.color} onPick={onPaint} />
          <button type="button" title="删除连线" aria-label="删除连线" onClick={onRemove} className="size-7 pointer-coarse:size-8 flex items-center justify-center rounded-lg text-danger hover:bg-sunken"><Trash2 size={14} /></button>
        </div>
      </div>
    </Beside>
  )
}
