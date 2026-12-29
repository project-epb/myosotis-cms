import { useEffect, useRef, useState } from 'react'
import { ZoomIn, ZoomOut } from 'lucide-react'
import { fileExt, fileRef } from '@/shared/file-ref'
import { fileUrl } from '@/shared/model'
import { uploadFile } from '../../api'
import { MAX_ZOOM, firstBox, iconSide, isWhole, moveBox, zoomOf } from '../../cropBox'
import type { Box, Point, Size } from '../../faceBox'
import { useImageSize } from '../../imageSizes'
import { Button, Spinner } from '../primitives'

export interface IconSource { id: string, name: string, mime: string }

/** An SVG would lose its sharpness and a GIF its movement. */
export const canCrop = (mime: string) => mime.startsWith('image/') && !/svg|gif/.test(mime)

const MIDDLE = { x: 0.5, y: 0.5 }
/** Share of the frame one press of an arrow key moves the picture by. */
const STEP = 0.04
const ARROWS: Record<string, Point> = { ArrowLeft: { x: -STEP, y: 0 }, ArrowRight: { x: STEP, y: 0 }, ArrowUp: { x: 0, y: -STEP }, ArrowDown: { x: 0, y: STEP } }
const ZOOMS: Record<string, number> = { '+': 1.1, '=': 1.1, '-': 1 / 1.1, '_': 1 / 1.1 }

async function drawIcon(img: HTMLImageElement, box: Box, name: string) {
  const canvas = document.createElement('canvas'), side = canvas.width = canvas.height = iconSide(box), ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, box.x, box.y, box.side, box.side, 0, 0, side, side)
  const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/webp', 0.9))
  if (!blob) throw new Error('浏览器没能生成图片')
  // Safari writes no webp and answers with a PNG: go by what came out, not by what was asked for.
  return new File([blob], `${name.replace(/\.[^.]*$/, '').replace(/-图标$/, '')}-图标.${fileExt({ mime: blob.type })}`, { type: blob.type })
}

/** Cuts a square out of a stored picture for an icon. `onPick` takes the reference to use: a new file, or the picture itself. */
export function IconCrop({ file, onPick, onCancel }: { file: IconSource, onPick: (ref: string) => Promise<void>, onCancel: () => void }) {
  const root = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null), frame = useRef<HTMLDivElement>(null), img = useRef<HTMLImageElement>(null)
  const [size, setSize] = useState<Size | null>(null)
  const [unreadable, setUnreadable] = useState(false)
  // Until the person moves it, the box follows the face, which for a new upload is found a moment later.
  const [moved, setMoved] = useState<Box | null>(null)
  const face = useImageSize(file.id)?.face ?? null
  const box = moved ?? (size && firstBox(size, face))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Several events may come between two renders; each goes on from the one before.
  const latest = useRef(box)
  latest.current = box
  const move = (from: Point, to: Point, zoom: number, start = latest.current) => {
    if (start && size) setMoved(latest.current = moveBox(start, from, to, zoom, size))
  }

  const at = (e: { clientX: number, clientY: number }): Point => {
    const r = frame.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }
  }
  const fingers = useRef(new Map<number, Point>())
  const held = useRef<{ box: Box | null, middle: Point, spread: number } | null>(null)
  const grip = () => {
    const [a, b = a] = [...fingers.current.values()]
    return { middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, spread: Math.hypot(a.x - b.x, a.y - b.y) }
  }
  const hold = () => { held.current = fingers.current.size ? { box: latest.current, ...grip() } : null }
  const release = (e: React.PointerEvent) => { if (fingers.current.delete(e.pointerId)) hold() }

  const wheel = useRef<(e: WheelEvent) => void>(null)
  wheel.current = e => {
    e.preventDefault()
    // A pinch on a trackpad comes as a wheel with Ctrl held, in much smaller steps.
    move(at(e), at(e), 2 ** (-(e.ctrlKey ? 0.01 : 0.002) * e.deltaY))
  }
  useEffect(() => {
    root.current!.focus()
    // React's own wheel listeners are passive and cannot keep the window from scrolling.
    const el = stage.current!, on = (e: WheelEvent) => wheel.current!(e)
    el.addEventListener('wheel', on, { passive: false })
    return () => el.removeEventListener('wheel', on)
  }, [])

  // Cancelled while the icon uploads: it must not be set after all.
  const gone = useRef(false)
  useEffect(() => { gone.current = false; return () => { gone.current = true } }, [])
  const use = async (whole: boolean) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const ref = fileRef(whole ? file : await uploadFile(await drawIcon(img.current!, box!, file.name)))
      if (!gone.current) await onPick(ref)
    } catch (e) {
      setError(`图标没有保存成功：${e instanceof Error ? e.message : '上传失败'}。选好的范围还在，可以再试一次。`)
    } finally { setBusy(false) }
  }
  const confirm = () => { if (box && size) void use(isWhole(box, size)) }

  const key = (e: React.KeyboardEvent) => {
    const { tagName } = e.target as HTMLElement
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (ZOOMS[e.key]) move(MIDDLE, MIDDLE, ZOOMS[e.key])
    // On the slider the arrows are the slider's, and Enter on a button presses that button.
    else if (ARROWS[e.key] && tagName !== 'INPUT') move({ x: 0, y: 0 }, ARROWS[e.key], 1)
    else if (e.key === 'Enter' && tagName !== 'BUTTON') confirm()
    else return
    e.preventDefault()
  }

  const zoom = box && size ? zoomOf(box, size) : 1
  return (
    <div ref={root} tabIndex={-1} role="group" aria-label="裁切图标" className="px-5 max-sm:px-3 pb-4 pt-1 space-y-3 outline-none" onKeyDown={key}>
      <div ref={stage} data-crop-stage className="relative h-80 overflow-hidden rounded-lg bg-sunken touch-none select-none cursor-grab active:cursor-grabbing flex items-center justify-center"
        onPointerDown={e => {
          if (e.button || fingers.current.size === 2) return
          e.currentTarget.setPointerCapture(e.pointerId)
          fingers.current.set(e.pointerId, at(e))
          hold()
        }}
        onPointerMove={e => {
          if (!fingers.current.has(e.pointerId) || !held.current) return
          fingers.current.set(e.pointerId, at(e))
          const { box: start, middle, spread } = held.current, now = grip()
          move(middle, now.middle, spread && now.spread ? now.spread / spread : 1, start)
        }}
        onPointerUp={release} onPointerCancel={release}>
        <div ref={frame} data-crop-frame className="relative size-64 shrink-0">
          <img ref={img} src={fileUrl(file.id, 1600)} alt="" draggable={false} className="image-checker absolute max-w-none"
            style={box && size ? { width: `${size.width / box.side * 100}%`, height: `${size.height / box.side * 100}%`, left: `${-box.x / box.side * 100}%`, top: `${-box.y / box.side * 100}%` } : { opacity: 0 }}
            onLoad={e => setSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })} onError={() => setUnreadable(true)} />
          {size && <div className="absolute inset-0 rounded-[3px] shadow-[0_0_0_2px_#fff,0_0_0_3px_#0008,0_0_0_9999px_#0009] pointer-events-none" />}
          {!size && <div className="absolute inset-0 flex items-center justify-center text-center text-[13px] text-muted">{unreadable ? '浏览器打不开这张图，没法裁切，可以直接使用整张图。' : <Spinner />}</div>}
        </div>
      </div>
      <div className="flex items-center gap-2 text-muted">
        <ZoomOut size={15} className="shrink-0" />
        <input type="range" aria-label="缩放" min={0} max={Math.log2(MAX_ZOOM)} step={0.01} value={Math.log2(zoom)} disabled={!size}
          onChange={e => move(MIDDLE, MIDDLE, 2 ** Number(e.target.value) / zoom)} className="flex-1 min-w-0 accent-[var(--myo-accent)]" />
        <ZoomIn size={15} className="shrink-0" />
      </div>
      <p className="text-xs text-muted">拖动图片，把想要的部分放进方框。裁好的图标会另存一份，原图不变。</p>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      <div className="flex items-center gap-2">
        <Button variant="outline" disabled={busy} onClick={() => void use(true)}>使用整张图</Button>
        <span className="flex-1" />
        <Button onClick={onCancel}>取消</Button>
        <Button variant="solid" disabled={busy || !size} onClick={confirm}>{busy && <Spinner />} 确定</Button>
      </div>
    </div>
  )
}
