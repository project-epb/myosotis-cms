import { useRef, useState, type ReactNode } from 'react'
import { Background, BackgroundVariant, useViewportStore } from '@xyflow/react'
import { Settings2 } from 'lucide-react'
import { CANVAS_GRID, type CanvasLook } from '@/shared/canvas'
import { Popover, cx, useMediaQuery } from '../primitives'

/** Closer together than this on the screen, dots and lines turn into a grey haze: every other one goes. */
const CLOSEST = 11

export function Ground({ pattern }: { pattern: CanvasLook['pattern'] }) {
  const zoom = useViewportStore(s => s.transform[2])
  if (pattern === 'none') return null
  let gap = CANVAS_GRID
  while (gap * zoom < CLOSEST) gap *= 2
  return pattern === 'dots'
    ? <Background variant={BackgroundVariant.Dots} gap={gap} size={2.2 / zoom} color="var(--canvas-dot)" />
    : <><Background id="fine" variant={BackgroundVariant.Lines} gap={gap} color="var(--canvas-rule)" /><Background id="strong" variant={BackgroundVariant.Lines} gap={gap * 5} color="var(--canvas-rule-strong)" /></>
}

export function LookButton({ look, onLook }: { look: CanvasLook, onLook: (next: CanvasLook) => void }) {
  const [open, setOpen] = useState(false)
  const coarse = useMediaQuery('(pointer: coarse)')
  const button = useRef<HTMLButtonElement>(null)
  const choice = <T extends string | undefined>(label: string, value: T, options: (readonly [T, string])[], pick: (v: T) => void): ReactNode => (
    <div className="flex items-center justify-between gap-4">
      <span className="text-ink-soft">{label}</span>
      <div role="group" aria-label={label} className="inline-flex rounded-md border border-line overflow-hidden">
        {options.map(([v, name]) => <button key={name} type="button" aria-pressed={v === value} onClick={() => pick(v)} className={cx('h-7 pointer-coarse:h-9 px-2.5', v === value ? 'bg-accent-soft text-accent' : 'text-ink-soft hover:bg-sunken')}>{name}</button>)}
      </div>
    </div>
  )
  return (
    <div className="relative">
      <button ref={button} type="button" title="白板设置" aria-label="白板设置" aria-expanded={open} onClick={() => setOpen(o => !o)}
        className={cx('flex items-center justify-center rounded-lg text-ink-soft hover:bg-sunken hover:text-ink', coarse ? 'size-10' : 'size-7')}><Settings2 size={15} /></button>
      <Popover open={open} onClose={() => { setOpen(false); button.current?.focus() }} align="right" className="w-72 p-3 space-y-2.5 text-[13px]">
        {choice('背景', look.theme, [[undefined, '跟随系统'], ['light', '亮色'], ['dark', '暗色']], theme => onLook({ ...look, theme }))}
        {choice('底纹', look.pattern, [['none', '无'], ['dots', '圆点'], ['lines', '网格']], pattern => onLook({ ...look, pattern }))}
        <label className="flex items-center gap-2 pointer-coarse:min-h-9 cursor-pointer text-ink-soft"><input type="checkbox" checked={look.snap} onChange={e => onLook({ ...look, snap: e.target.checked })} className="accent-accent" />移动卡片时吸附到网格</label>
        <p className="text-xs text-muted">打开这块白板的人看到的都一样。</p>
      </Popover>
    </div>
  )
}
