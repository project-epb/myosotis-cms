import { useLayoutEffect, useRef } from 'react'
import { Minus, Plus } from 'lucide-react'
import { Enlarged, EnlargedBar, TOOL, ZoomLevel, useEnlarged } from './Enlarged'
import { IconButton, cx } from './primitives'
import { useZoom } from './zoom'

/** A diagram drawn in a body (codeblocks.ts), as it was when it was opened. */
export interface DiagramView { svg: SVGSVGElement, title: string, index: number }

const DIAGRAM = 'figure.diagram[tabindex]'
export const bodyDiagrams = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(DIAGRAM)]

/** The diagram a click or key in a body was on, unless it was for a link in it or selected some of its text. */
export function diagramAt(root: HTMLElement, target: Element): DiagramView | null {
  const box = target.closest<HTMLElement>(DIAGRAM), svg = box?.querySelector('svg')
  if (!box || !svg || target.closest('a') || !getSelection()?.isCollapsed) return null
  return { svg: svg.cloneNode(true) as SVGSVGElement, title: box.querySelector('figcaption')?.textContent?.trim() ?? '', index: bodyDiagrams(root).indexOf(box) }
}

interface Props { onClose: () => void, returnTo: (index: number) => HTMLElement | undefined, /** A link in it was followed or opened. */ onLink: (e: React.MouseEvent) => void }

/** Diagrams over the whole window, to zoom into and move around (spec: 2026-12-26-image-viewer). */
export function DiagramViewer({ view, ...props }: Props & { view: DiagramView | null }) {
  return useEnlarged(view, (view, closing) => <Viewer key={view.index} {...view} {...props} closing={closing} />)
}

/** Around it when it fits, and how far a small one is enlarged for that. */
const MARGIN = 24, GROW = 2

function Viewer({ svg, title, index, closing, onClose, returnTo, onLink }: Props & DiagramView & { closing: boolean }) {
  const stage = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null)
  const { width, height } = svg.viewBox.baseVal
  const home = () => {
    const { clientWidth: w, clientHeight: h } = stage.current!
    const k = Math.max(Math.min((w - 2 * MARGIN) / width, (h - 2 * MARGIN) / height, GROW), 0.01)
    return { k, x: (w - width * k) / 2, y: (h - height * k) / 2 }
  }
  const zoom = useZoom(stage, {
    target: () => sheet.current,
    // Its size, not a scale: drawn anew at every size, the lines and words stay sharp.
    draw: (el, { k, x, y }) => {
      el.style.width = `${width * k}px`
      el.style.height = `${height * k}px`
      el.style.transform = `translate(${x}px, ${y}px)`
    },
    home,
    range: () => { const { k } = home(); return { min: Math.min(k, 1) / 2, max: Math.max(8, k * 4) } },
    touch: true,
  })
  useLayoutEffect(() => {
    Object.assign(svg.style, { width: '100%', height: '100%', maxWidth: 'none', display: 'block' })
    sheet.current!.replaceChildren(svg)
    zoom.home()
  }, [svg])
  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return
    const by = { ArrowUp: [0, 80], ArrowDown: [0, -80], ArrowLeft: [80, 0], ArrowRight: [-80, 0] }[e.key]
    if (by) { e.preventDefault(); zoom.move(by[0], by[1], true) }
  }
  return (
    <Enlarged label={title || '流程图'} closing={closing} onClose={onClose} onKey={onKey} zoom={zoom} returnTo={() => returnTo(index)}>
      <EnlargedBar onClose={onClose} tools={<>
        <IconButton aria-label="缩小" title="缩小 (-)" onClick={() => zoom.by(1 / 1.5)} className={cx(TOOL, 'pointer-coarse:hidden')}><Minus size={18} /></IconButton>
        {zoom.zoomed !== null && <ZoomLevel level={zoom.zoomed} onHome={() => zoom.home(true)} />}
        <IconButton aria-label="放大" title="放大 (+)" onClick={() => zoom.by(1.5)} className={cx(TOOL, 'pointer-coarse:hidden')}><Plus size={18} /></IconButton>
      </>}>
        <span className="flex-1 min-w-0 truncate text-sm">{title}</span>
      </EnlargedBar>
      <div ref={stage} data-stage className="relative flex-1 min-h-0 overflow-hidden touch-none select-none cursor-grab data-grip:cursor-grabbing" onDoubleClick={() => zoom.home(true)}>
        <div ref={sheet} className="diagram-sheet absolute top-0 left-0" onClick={e => { if ((e.target as Element).closest('a')) onLink(e) }} />
      </div>
    </Enlarged>
  )
}
