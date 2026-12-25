import type { ReactNode } from 'react'
import { useReactFlow } from '@xyflow/react'
import '@xyflow/react/dist/base.css'
import './flow.css'
import { CircleHelp, Maximize2, Minimize2, Minus, Plus, Scan } from 'lucide-react'
import { cx, useMediaQuery } from '../primitives'

/** A box floating over a canvas or a graph. */
export const PANEL = 'rounded-xl border border-line bg-surface shadow-lg shadow-black/5'

/** The view's own buttons, in the top right corner. On a touch screen two fingers zoom. */
export function ViewBar({ onFit, full, onFull, onHelp, children }: { onFit: () => void, full?: boolean, onFull?: () => void, onHelp?: () => void, children?: ReactNode }) {
  const coarse = useMediaQuery('(pointer: coarse)')
  const flow = useReactFlow()
  const button = (label: string, onClick: () => void, icon: ReactNode) =>
    <button type="button" title={label} aria-label={label} onClick={onClick} className={cx('flex items-center justify-center rounded-lg text-ink-soft hover:bg-sunken hover:text-ink', coarse ? 'size-10' : 'size-7')}>{icon}</button>
  return (
    <div className={cx(PANEL, 'absolute z-10 right-3 top-3 flex items-center p-0.5')}>
      {!coarse && button('缩小', () => void flow.zoomOut({ duration: 150 }), <Minus size={15} />)}
      {!coarse && button('放大', () => void flow.zoomIn({ duration: 150 }), <Plus size={15} />)}
      {button('显示全部', onFit, <Scan size={15} />)}
      {onFull && button(full ? '退出全屏' : '全屏', onFull, full ? <Minimize2 size={14} /> : <Maximize2 size={14} />)}
      {children}
      {onHelp && button('白板帮助', onHelp, <CircleHelp size={15} />)}
    </div>
  )
}
