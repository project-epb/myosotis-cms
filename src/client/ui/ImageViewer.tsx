import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import { Check, ChevronLeft, ChevronRight, Copy, ExternalLink, Info, RefreshCw, X } from 'lucide-react'
import { api, type FileRow } from '../api'
import { faceSet, imageMissing, imageSize } from '../imageSizes'
import { useReadOnly } from '../readOnly'
import { useCurrentWorkspace, wsApi } from '../store'
import { redoThumbs } from '../thumbs'
import { FaceFrame } from './FaceFrame'
import { formatSize } from './FileBrowser'
import { usePageLink } from './peek'
import { UPLOAD, fileIdInUrl, fileRef } from '@/shared/file-ref'
import { THUMB_WIDTHS, thumbShrinks, type Face } from '@/shared/model'
import { Button, IconButton, Spinner, cx, formatTime, usePresence } from './primitives'

/** `thumb` is what the page already shows; `id` is set for stored files, not for external pictures. */
export interface ViewerImage { thumb: string, full: string, alt: string, id?: string }
export interface ImageView { images: ViewerImage[], index: number }
interface Size { width: number, height: number }
interface Usage { file: FileRow, pages: { id: string, title: string }[] }

const DECORATION = '.emoji, .mention-icon, .callout-icon-img'

/** The pictures of a rendered body that open in the viewer, in reading order: not those in links, icons, or known to be broken. */
export function bodyImages(root: HTMLElement) {
  return [...root.querySelectorAll('img')].filter(img => {
    if (img.closest('a') || img.matches(DECORATION)) return false
    if (img.dataset.full) return !(img.complete ? !img.naturalWidth : imageMissing(fileIdInUrl(img.dataset.full) ?? ''))
    // Pictures drawn by components and embedded views belong to them.
    return /^(https?:|data:)/.test(img.getAttribute('src') ?? '') && !img.closest('[data-myo-component], .view-embed') && !(img.complete && !img.naturalWidth)
  })
}

export const viewerImage = (img: HTMLImageElement): ViewerImage =>
  ({ thumb: img.currentSrc || img.src, full: img.dataset.full ?? img.src, alt: img.alt.trim(), id: fileIdInUrl(img.dataset.full ?? '') ?? undefined })

const hostOf = (url: string) => { try { return new URL(url).host } catch { return '' } }
const typeName = (mime: string) => mime.replace(/^image\/(x-)?/, '').replace(/\+.*$/, '').toUpperCase()

interface ViewerProps {
  onMove?: (index: number) => void
  onClose: () => void
  /** The page the pictures are on, left out of 「其他页面」. */
  pageId?: string
  /** Where focus goes when the element that opened `full` is gone (the body was rendered again meanwhile). */
  returnTo?: (full: string) => HTMLElement | null | undefined
  /** A page was opened from the viewer. */
  onLeave?: () => void
}

/** Pictures full screen, with what is known about them in the corner (spec: 2026-12-26-image-viewer). */
export function ImageViewer({ view, ...props }: ViewerProps & { view: ImageView | null }) {
  const { shown, closing } = usePresence(!!view)
  // The last view, shown while it fades out.
  const last = useRef(view)
  if (view) last.current = view
  if (!shown || !last.current) return null
  return createPortal(<Viewer {...last.current} {...props} closing={closing} />, document.body)
}

function Viewer({ images, index, closing, onMove, onClose, pageId, returnTo, onLeave }: ViewerProps & ImageView & { closing: boolean }) {
  const root = useRef<HTMLDivElement>(null)
  const image = images[index]
  const { id } = image
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState('')
  const [marking, setMarking] = useState(false)
  /** The face being framed by hand; null when none is. */
  const [framing, setFraming] = useState<Face | null>(null)
  const pageLink = usePageLink()

  // The server refuses guests and files of other workspaces: do not ask.
  const role = useCurrentWorkspace()?.role
  const asks = !!id && !!role && role !== 'guest' && !imageMissing(id)
  const [usages, setUsages] = useState<Record<string, Usage | null>>({})
  const usage = id ? usages[id] : undefined
  const loading = asks && usage === undefined
  useEffect(() => {
    if (!loading) return
    const keep = (u: Usage | null) => setUsages(all => ({ ...all, [id!]: u }))
    api<Usage>(wsApi(`/files/${id}/usage`)).then(keep, () => keep(null))
  }, [id, loading])

  const [measured, setMeasured] = useState<Record<string, Size>>({})
  const file = usage?.file
  const noted = file ?? (id ? imageSize(id) : null)
  const mime = noted?.mime ?? /^data:(image\/[\w.+-]+)/.exec(image.full)?.[1]
  const vector = mime ? mime.includes('svg') : /\.svg([?#]|$)/i.test(image.full)
  const stored = noted?.width && noted.height ? { width: noted.width, height: noted.height } : null
  // Photos with a rotation tag are stored with their sides swapped, so what the browser drew wins. Not for SVG: without
  // a size of its own the browser makes one up.
  const size = (vector ? stored ?? measured[image.full] : measured[image.full] ?? stored) ?? null

  const host = id ? '' : hostOf(image.full)
  const name = file?.name ?? (loading ? '' : host || image.alt)
  const meta = [size && `${size.width} × ${size.height}`, file && formatSize(file.size)].filter(Boolean).join(' · ')
  // Uploads are inserted with the file name as their description, less the brackets (fileMarkdown).
  const alt = image.alt && image.alt !== name && image.alt !== file?.name.replace(/[[\]]/g, '') ? image.alt : ''
  const pages = usage?.pages.filter(p => p.id !== pageId)

  const many = images.length > 1
  const move = (by: number) => { const to = index + by; if (images[to] && !framing) onMove?.(to) }

  const readOnly = !!useReadOnly()
  const failure = (e: unknown) => e instanceof Error ? e.message : '操作失败'
  /** How making the thumbnails again goes, by file: it may still run when the next picture is shown. */
  const [redone, setRedone] = useState<Record<string, { note?: string, busy?: boolean, done?: boolean, failed?: boolean }>>({})
  const redo = async (f: FileRow) => {
    const tell = (r: typeof redone[string]) => setRedone(all => ({ ...all, [f.id]: r }))
    tell({ busy: true })
    try { tell(await redoThumbs(wsApi(''), f) ? { done: true } : { note: '这个浏览器处理不了这张图，已改由服务器重新生成' }) }
    catch (e) { tell({ note: failure(e), failed: true }) }
  }

  const [saving, setSaving] = useState(false)
  const [refused, setRefused] = useState('')
  useEffect(() => setRefused(''), [id])
  const saveFace = async (f: FileRow, face: Face) => {
    setSaving(true)
    setRefused('')
    try {
      await api(wsApi(`/files/${f.id}/face`), { method: 'PUT', body: { face, manual: true } })
      setUsages(all => ({ ...all, [f.id]: { ...all[f.id]!, file: { ...f, face } } }))
      faceSet(f.id, { ...f, face })
      if (framing) { setFraming(null); mark(true) }
    } catch (e) { setRefused(failure(e)) } finally { setSaving(false) }
  }
  const startFraming = () => {
    setRefused('')
    setFraming(noted?.face ?? [])
    // The button pressed goes with the panel.
    root.current?.focus({ preventScroll: true })
  }
  const stopFraming = () => { if (!saving) { setFraming(null); setRefused(''); root.current?.focus({ preventScroll: true }) } }

  const scroller = useRef<HTMLDivElement>(null)
  const onKey = useRef((_: KeyboardEvent) => {})
  onKey.current = e => {
    // Nothing under the viewer may react: the dialog it was opened from also closes on Escape.
    e.stopPropagation()
    if (e.key === 'Escape') (framing ? stopFraming : onClose)()
    if (e.key === 'Tab') {
      const stops = [...root.current!.querySelectorAll<HTMLElement>('a[href], button, input')], at = stops.indexOf(document.activeElement as HTMLElement)
      e.preventDefault()
      stops[e.shiftKey ? (at <= 0 ? stops.length : at) - 1 : (at + 1) % stops.length]?.focus()
    }
    // With a modifier the arrows are the browser's (back and forward).
    if (e.altKey || e.metaKey || e.ctrlKey || (e.shiftKey && e.key !== ' ')) return
    if (e.key === 'ArrowLeft') move(-1)
    if (e.key === 'ArrowRight') move(1)
    // By hand: the browser scrolls what has the focus, which is the dialog or one of its buttons, never the picture.
    const box = scroller.current
    if (!box || (e.key === ' ' && (e.target as Element).closest('button, input'))) return
    const page = Math.round(box.clientHeight * 0.9)
    const by = { ArrowUp: -60, ArrowDown: 60, PageUp: -page, PageDown: page, ' ': e.shiftKey ? -page : page, Home: -box.scrollHeight, End: box.scrollHeight }[e.key]
    if (by === undefined) return
    e.preventDefault()
    box.scrollBy({ top: by })
  }
  const back = useRef(returnTo)
  back.current = returnTo
  const opened = useRef(image.full)
  useLayoutEffect(() => {
    if (closing) return
    const from = document.activeElement as HTMLElement | null
    root.current?.focus({ preventScroll: true })
    const key = (e: KeyboardEvent) => onKey.current(e)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('keydown', key, true)
      ;(from?.isConnected ? from : back.current?.(opened.current))?.focus({ preventScroll: true })
    }
  }, [closing])

  const touch = useRef<{ x: number, y: number, across?: boolean } | null>(null)
  const onTouchStart = (e: React.TouchEvent) => {
    // Two fingers, or one while zoomed in, are the browser's own zooming and panning.
    touch.current = !framing && e.touches.length === 1 && (window.visualViewport?.scale ?? 1) < 1.01 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null
  }
  const onTouchMove = (e: React.TouchEvent) => {
    if (!touch.current || touch.current.across) return
    const dx = Math.abs(e.touches[0].clientX - touch.current.x), dy = Math.abs(e.touches[0].clientY - touch.current.y)
    if (Math.max(dx, dy) < 8) return
    // The first direction decides: a finger that scrolls also drifts sideways, and must not turn to the next picture.
    if (dx > dy) touch.current.across = true
    else touch.current = null
  }
  const onTouchEnd = (e: React.TouchEvent) => {
    if (!touch.current) return
    const dx = e.changedTouches[0].clientX - touch.current.x, dy = e.changedTouches[0].clientY - touch.current.y
    touch.current = null
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) move(dx < 0 ? 1 : -1)
  }

  const mark = (on: boolean) => {
    setMarking(on)
    // On a phone the panel lies over the part of the picture where the face usually is.
    if (on && innerWidth < 640) { setOpen(false); root.current?.focus({ preventScroll: true }) }
  }
  const copy = () => {
    void navigator.clipboard.writeText(`![${(image.alt || file?.name || '').replace(/[[\]]/g, '')}](${!id ? image.full : noted ? fileRef({ ...noted, id }) : `${UPLOAD}${id}`})`)
    setCopied(image.full)
  }
  // React events bubble from a portal to what rendered it: a double click would switch the body to editing.
  const stop = (e: React.SyntheticEvent) => e.stopPropagation()
  const tool = 'size-9 shrink-0 text-white/80! hover:bg-white/15! hover:text-white!'

  return (
    <div ref={root} data-layer data-image-viewer role="dialog" aria-modal="true" aria-label="查看图片" tabIndex={-1}
      // Always on black, so its colours are the dark ones whatever the theme.
      style={{ colorScheme: 'dark' }}
      className={cx('fixed inset-0 z-[70] flex flex-col bg-black text-white font-sans outline-none pt-[env(safe-area-inset-top)]',
        !framing && 'cursor-zoom-out', closing ? 'pointer-events-none motion-safe:animate-fade-out' : 'motion-safe:animate-fade-in')}
      onPointerDown={stop} onMouseDown={stop} onDoubleClick={stop} onContextMenu={stop}
      // detail > 1: the second click of a double click on the picture in the body.
      onClick={e => { stop(e); if (!framing && e.detail < 2 && !(e.target as Element).closest('[data-keep]')) onClose() }}>
      {framing && file && (
        <div className="relative z-10 h-13 shrink-0 flex items-center gap-2 px-4 max-sm:px-3">
          <p role={refused ? 'alert' : undefined} className={cx('flex-1 min-w-0 text-sm max-sm:text-xs line-clamp-2', refused ? 'text-[#ff9b8f]' : 'text-white/80')}>
            {refused || (framing.length ? '拖动方框或四角来调整，在框外拖动可以重画' : '在脸上拖出一个方框，卡片和横幅裁切时会对准它')}
          </p>
          <Button size="sm" disabled={saving} className="text-white/80! hover:bg-white/15! hover:text-white!" onClick={stopFraming}>取消</Button>
          <Button size="sm" variant="solid" disabled={saving || !framing.length} onClick={() => void saveFace(file, framing)}>{saving && <Spinner />} 保存</Button>
        </div>
      )}
      <div className={cx('relative z-10 h-13 shrink-0 flex items-center gap-3 pl-4 pr-2 max-sm:gap-2 max-sm:pl-3 max-sm:pr-1', framing && 'hidden')}>
        <div className="flex-1 min-w-0 flex">
          <div data-keep className="min-w-0 flex items-baseline gap-x-3 cursor-auto select-text max-sm:flex-col max-sm:gap-0">
            {name && <span title={name} className="max-w-full truncate text-sm">{name}</span>}
            {meta && <span className="shrink-0 max-w-full truncate text-xs max-sm:text-[11px] text-white/65 tabular-nums">{meta}</span>}
          </div>
        </div>
        {many && <span aria-live="polite" className="shrink-0 text-[13px] text-white/80 tabular-nums">{index + 1} / {images.length}</span>}
        <div data-keep className="flex items-center gap-0.5 cursor-auto">
          <IconButton aria-label="图片信息" title="图片信息" aria-expanded={open} onClick={() => setOpen(o => !o)} className={cx(tool, open && 'bg-white/15')}><Info size={18} /></IconButton>
          <a href={image.full} target="_blank" rel="noopener noreferrer" aria-label="打开原图" title="打开原图" className={cx('inline-flex items-center justify-center rounded transition-colors', tool)}><ExternalLink size={18} /></a>
          <IconButton aria-label="关闭" title="关闭 (Esc)" onClick={onClose} className={tool}><X size={20} /></IconButton>
        </div>
      </div>

      {open && !framing && (
        <div data-keep role="group" aria-label="图片信息"
          className="absolute z-20 right-3 top-[calc(env(safe-area-inset-top)+3.25rem)] w-72 max-w-[calc(100%-1.5rem)] max-h-[70dvh] cursor-auto overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface text-ink text-[13px] leading-5 divide-y divide-line shadow-xl shadow-black/40 motion-safe:animate-drop-in">
          {(alt || host || mime || file || noted) && (
            <dl className="px-4 py-3 space-y-2">
              {alt && <Row label="说明">{alt}</Row>}
              {host && <Row label="来源">{host}</Row>}
              {mime && <Row label="类型">{typeName(mime)}</Row>}
              {file && <Row label="上传时间">{formatTime(file.createdAt)}</Row>}
              {noted && !vector && (
                <Row label="人脸">
                  <div className="flex items-center gap-3">
                    <div className="flex-1">{noted.face?.length ? (
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={marking} onChange={e => mark(e.target.checked)} className="accent-[var(--myo-accent)]" />标出
                      </label>
                    ) : noted.face ? '没有' : '还没有识别'}</div>
                    {asks && file && (
                      <>
                        <button disabled={readOnly || saving} onClick={startFraming} className={word}>{noted.face?.length ? '修改' : '框选'}</button>
                        {noted.face?.length ? <button disabled={readOnly || saving} onClick={() => void saveFace(file, [])} className={word}>清除</button> : null}
                      </>
                    )}
                  </div>
                  {refused && <p role="alert" className="mt-1 text-xs text-danger">{refused}</p>}
                </Row>
              )}
            </dl>
          )}
          <div className="p-1.5">
            <Action icon={copied === image.full ? <Check size={15} /> : <Copy size={15} />} onClick={copy}>{copied === image.full ? '已复制' : '复制插入代码'}</Action>
            {asks && file && THUMB_WIDTHS.some(w => thumbShrinks(file, w)) && (
              <>
                <Action icon={redone[file.id]?.done ? <Check size={15} /> : <RefreshCw size={15} className={cx(redone[file.id]?.busy && 'animate-spin')} />}
                  disabled={readOnly || redone[file.id]?.busy} onClick={() => void redo(file)}>
                  <span aria-live="polite">{redone[file.id]?.busy ? '正在重新生成缩略图…' : redone[file.id]?.done ? '已重新生成缩略图' : '重新生成缩略图'}</span>
                </Action>
                {redone[file.id]?.note && <p role={redone[file.id].failed ? 'alert' : 'status'} className={cx('pl-[33px] pr-2.5 pb-1.5 text-xs', redone[file.id].failed ? 'text-danger' : 'text-muted')}>{redone[file.id].note}</p>}
              </>
            )}
          </div>
          {loading && <div className="px-4 py-3"><Spinner /></div>}
          {pages && (
            <div className="px-4 py-3">
              {pages.length ? <div className="text-xs text-muted mb-1.5">{pageId ? '用到这张图的其他页面' : '用到这张图的页面'}</div>
                : <div className="text-muted">{pageId ? '没有其他页面用到这张图' : '没有页面用到这张图'}</div>}
              <ul className="space-y-1">
                {pages.map(p => {
                  const link = pageLink(p.id)
                  // Left alone, a click with a modifier opens a tab and the viewer stays.
                  return <li key={p.id}><Link to={link.to} onClick={e => { link.onClick(e); if (e.defaultPrevented) { onClose(); onLeave?.() } }} className="text-accent hover:underline break-words">{p.title || '未命名'}</Link></li>
                })}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="relative flex-1 min-h-0" onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={() => { touch.current = null }}>
        {/* The key starts every picture at its top. Its size is what the picture's cqw and cqh are measured against.
            No overscroll-contain: after a pinch it would keep one finger from moving the enlarged view. */}
        <div key={`${index} ${image.full}`} ref={scroller} className="absolute inset-0 flex overflow-x-hidden overflow-y-auto scroll-thin [container-type:size]">
          <Picture image={image} size={size} vector={vector} mark={marking && !framing ? noted?.face : null} frame={framing} onFrame={setFraming} onMeasure={s => setMeasured(all => ({ ...all, [image.full]: s }))} />
        </div>
        {many && !framing && <Turn side="left" disabled={!index} onClick={() => move(-1)} />}
        {many && !framing && <Turn side="right" disabled={index === images.length - 1} onClick={() => move(1)} />}
      </div>
    </div>
  )
}

function Row({ label, children }: { label: string, children: ReactNode }) {
  return <div className="flex gap-3"><dt className="w-14 shrink-0 text-muted">{label}</dt><dd className="flex-1 min-w-0 break-words">{children}</dd></div>
}

/** A command that reads as a word in a line of text. */
const word = 'shrink-0 -mx-1.5 -my-2 px-1.5 py-2 text-accent hover:underline disabled:opacity-40 disabled:pointer-events-none'

function Action({ icon, children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon: ReactNode }) {
  return <button {...rest} className="w-full min-h-8 px-2.5 py-1.5 flex items-center gap-2 rounded-md text-left transition-colors hover:bg-sunken disabled:opacity-60 disabled:pointer-events-none"><span className="shrink-0 text-muted">{icon}</span>{children}</button>
}

/** aria-disabled, not disabled: a disabled button drops the focus it has when the last picture is reached. */
function Turn({ side, disabled, onClick }: { side: 'left' | 'right', disabled: boolean, onClick: () => void }) {
  const label = side === 'left' ? '上一张' : '下一张'
  return (
    <button data-keep aria-label={label} title={label} aria-disabled={disabled} onClick={onClick}
      className={cx('absolute top-1/2 -translate-y-1/2 size-10 rounded-full bg-black/55 text-white flex items-center justify-center transition-colors',
        side === 'left' ? 'left-2 sm:left-4' : 'right-2 sm:right-4', disabled ? 'opacity-30 cursor-default' : 'cursor-pointer hover:bg-black/80')}>
      {side === 'left' ? <ChevronLeft size={22} /> : <ChevronRight size={22} />}
    </button>
  )
}

/** Taller than this many times its width, a picture is read by scrolling: whole, its text would be too small (spec, decision 11). */
const LONG = 2.5

/**
 * One picture, as large as the room and its own pixels allow (a long one: as wide): the thumbnail at once, then the original
 * in the same place. Centred by its margins: centring by the flex container would put the top of a long one out of reach.
 */
function Picture({ image, size, vector, mark, frame, onFrame, onMeasure }: { image: ViewerImage, size: Size | null, vector: boolean, /** Outlined on the picture. */ mark?: Face | null, /** Being framed by hand. */ frame: Face | null, onFrame: (face: Face) => void, onMeasure: (size: Size) => void }) {
  const [src, setSrc] = useState(image.thumb)
  const [drawn, setDrawn] = useState<Size | null>(null)
  const [failed, setFailed] = useState({ thumb: false, full: false })
  const measure = useRef(onMeasure)
  measure.current = onMeasure
  useEffect(() => {
    const img = new Image()
    img.onload = () => {
      if (img.naturalWidth) measure.current({ width: img.naturalWidth, height: img.naturalHeight })
      setSrc(image.full)
      setFailed({ thumb: false, full: false })
    }
    img.onerror = () => setFailed(f => ({ ...f, full: true }))
    img.src = image.full
    return () => { img.onload = img.onerror = null }
  }, [image.full])

  if (failed.thumb && failed.full) return <p className="m-auto text-sm text-white/65">图片无法显示</p>

  let box: React.CSSProperties = { maxWidth: '100%', maxHeight: '100%' }
  const known = size ?? drawn
  /** As it is shown. */
  let shape: Size | null = null
  if (known?.width && known.height) {
    const turned = !!drawn && (drawn.width - drawn.height) * (known.width - known.height) < 0
    const [w, h] = turned ? [known.height, known.width] : [known.width, known.height]
    shape = { width: w, height: h }
    box = { width: `min(${vector ? '' : `${w}px, `}100cqw, ${h > w * LONG ? '48rem' : `${100 * w / h}cqh`})`, aspectRatio: `${w} / ${h}` }
  }
  return (
    <>
      {!drawn && <span className="absolute inset-0 m-auto size-fit"><Spinner /></span>}
      {/* decoding: an asynchronous decode would show the checkerboard for a moment when the original takes over. */}
      <div className="relative shrink-0 m-auto" style={box}>
        {/* Before its shape is known the box takes the picture's, which then cannot be a share of the box. */}
        <img data-keep src={src} alt={image.alt} decoding="sync" draggable={false}
          style={known?.width && known.height ? { width: '100%', height: '100%' } : { maxWidth: '100cqw', maxHeight: '100cqh' }}
          className={cx('block object-contain cursor-default', drawn ? 'image-checker' : 'opacity-0', failed.thumb && 'hidden')}
          onLoad={e => setDrawn({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
          onError={() => setFailed(f => ({ ...f, thumb: true }))} />
        {mark?.length && drawn && !failed.thumb ? (
          <span aria-hidden data-face className="pointer-events-none absolute rounded-sm border-2 border-[#ffd24a] shadow-[0_0_0_1px_#000a,inset_0_0_0_1px_#000a]"
            style={{ left: `${mark[0] * 100}%`, top: `${mark[1] * 100}%`, width: `${mark[2] * 100}%`, height: `${mark[3] * 100}%` }} />
        ) : null}
        {frame && shape && drawn && !failed.thumb && <FaceFrame face={frame} {...shape} onChange={onFrame} />}
      </div>
    </>
  )
}
