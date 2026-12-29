import { useRef, useState } from 'react'
import { Crop, File, FileText, ImagePlus, Images, Paintbrush, Puzzle, Smile, Table2, Trash2, Link2, Move, Presentation, Workflow } from 'lucide-react'
import { SYS, contentModelOf, coverProblem, cropPosition, iconProblem, isImageRef, ownCoverPosition, storedPosition, refUrl, fileUrl, type Props, modelSuffix } from '@/shared/model'
import type { EmojiStyle } from '@/shared/emoji-style'
import { fileIdOf, fileRef } from '@/shared/file-ref'
import { cutOf, cutThumb, cutVars } from '@/shared/icon-cut'
import { uploadFile } from '../../api'
import { useFace, useImageSize } from '../../imageSizes'
import type { Draft } from '../PageRoute'
import { setLocalIcon } from '../../store'
import { FilePicker } from '../FileBrowser'
import { IconCrop, canCrop } from './IconCrop'
import { EmojiIcon } from '../icons/EmojiIcon'
import { MediaPanel } from '../icons/MediaPanel'
import { Button, Modal, Spinner, cx } from '../primitives'


/** The picture of an icon `size` px wide, or the part of it the icon names; `fallback` when it cannot be shown. The box is up to `className` and `style`. */
export function IconImage({ icon, size, className, style, fallback }: { icon: string, size: number, className?: string, style?: React.CSSProperties, fallback?: React.ReactNode }) {
  const [broken, setBroken] = useState('')
  if (broken === icon) return fallback
  const cut = cutOf(icon)
  const img = { src: refUrl(icon, id => fileUrl(id, cutThumb(size, cut))), alt: '', draggable: false, onError: () => setBroken(icon) }
  return cut ? <span className={cx('icon-cut', className)} style={style}><img {...img} style={cutVars(cut) as React.CSSProperties} /></span>
    : <img {...img} className={className} style={style} />
}

/** A page icon: emoji text, or an image (`upload:<id>` or URL). `fallback` stands for none, and for an image that cannot be shown. */
export function PageIcon({ icon, size = 16, className, fallback = null, emojiStyle }: { icon: string | null | undefined, size?: number, className?: string, fallback?: React.ReactNode, /** For the icon of another workspace. */ emojiStyle?: EmojiStyle }) {
  if (!icon) return fallback
  if (isImageRef(icon)) return <IconImage icon={icon} size={size} className={cx('shrink-0 object-contain rounded-[3px]', className)} style={{ width: size, height: size }} fallback={fallback} />
  return <EmojiIcon emoji={icon} size={size} className={className} emojiStyle={emojiStyle} />
}

/**
 * A page's icon in lists: its own, else a glyph for what it is (collection, React component, style page, canvas, page, empty page).
 * `bodyLen` left out shows any page as a written one.
 */
export function NodeIcon({ node, size = 15, className }: { node: { icon: string | null, kind: string, contentModel?: string, bodyLen?: number }, size?: number, className?: string }) {
  const Glyph = node.kind === 'collection' ? Table2 : node.contentModel === 'tsx' ? Puzzle : node.contentModel === 'css' ? Paintbrush : node.contentModel === 'canvas' ? Workflow : node.contentModel === 'slides' ? Presentation : node.bodyLen === 0 ? File : FileText
  return <PageIcon icon={node.icon} size={size} className={className} fallback={<Glyph size={size - 1} className={cx('shrink-0 text-muted', className)} />} />
}

/** The faint `.tsx` / `.css` after a title (shared/model modelSuffix). Beside a truncated title it stays whole. */
export function ModelSuffix({ node, className }: { node: { title: string, contentModel?: string }, className?: string }) {
  const s = modelSuffix(node)
  return s ? <span className={cx('shrink-0 select-none font-normal text-muted/60', className)}>{s}</span> : null
}

/** The position by which a banner shows its picture as it does now. */
function shownPosition(img: HTMLImageElement) {
  const y = getComputedStyle(img).objectPosition.split(' ')[1]
  if (y.endsWith('%')) return 1 - parseFloat(y) / 100
  const spare = img.clientHeight - img.naturalHeight * Math.max(img.clientWidth / img.naturalWidth, img.clientHeight / img.naturalHeight)
  return spare < 0 ? Math.min(1, Math.max(0, 1 - parseFloat(y) / spare)) : 0.5
}

/** Full-width cover banner above the page; hover to change, remove or reposition it. */
export function PageCover({ draft }: { draft: Draft }) {
  const props = draft.draft.props ?? {}
  const cover = typeof props[SYS.cover] === 'string' ? props[SYS.cover] as string : ''
  const face = useFace(fileIdOf(cover))
  const img = useRef<HTMLImageElement>(null)
  const [editing, setEditing] = useState<number | null>(null)
  const drag = useRef<{ y: number, start: number, height: number } | null>(null)
  if (!cover || !isImageRef(cover)) return null
  const save = () => {
    if (editing !== null) draft.update('props', { ...(draft.draft.props ?? {}), [SYS.coverPosition]: storedPosition(editing) })
    setEditing(null)
  }
  const reset = () => {
    const { [SYS.coverPosition]: _, ...rest } = draft.draft.props ?? {}
    draft.update('props', rest)
    setEditing(null)
  }
  return (
    <div className={cx('group relative h-40 sm:h-56 w-full overflow-hidden bg-sunken select-none', editing !== null && 'cursor-ns-resize touch-none')}
      onPointerDown={e => {
        // Capturing the pointer would keep the click from the buttons.
        if (editing === null || (e.target as Element).closest('button')) return
        drag.current = { y: e.clientY, start: editing, height: e.currentTarget.clientHeight }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={e => {
        const d = drag.current
        if (!d || editing === null) return
        // Dragging the picture down reveals more of its top, i.e. a higher position.
        setEditing(Math.min(1, Math.max(0, d.start + (e.clientY - d.y) / (d.height * 2))))
      }}
      onPointerUp={() => { drag.current = null }}>
      {/* Its own box: as a container, the banner would hold on to the menus opened from it. */}
      <div className="absolute inset-0 pointer-events-none [container-type:size]">
        <img key={cover} ref={img} src={refUrl(cover, id => fileUrl(id, 1600))} alt="" draggable={false}
          className="w-full h-full object-cover" style={{ objectPosition: cropPosition('banner', editing ?? ownCoverPosition(props), face) }} />
      </div>
      {editing !== null && <div className="absolute inset-x-0 top-3 text-center text-xs text-white/90 drop-shadow pointer-events-none">上下拖动调整封面位置</div>}
      <div className={cx('absolute right-3 bottom-3 flex gap-1 transition', editing !== null ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100')}>
        {editing !== null
          ? <>
              {ownCoverPosition(props) !== null && <Button size="sm" className="bg-surface/90 backdrop-blur" onClick={reset}>恢复自动</Button>}
              <Button size="sm" className="bg-surface/90 backdrop-blur" onClick={() => setEditing(null)}>取消</Button>
              <Button size="sm" variant="solid" onClick={save}>保存位置</Button>
            </>
          : <>
              <Button size="sm" className="bg-surface/90 backdrop-blur" onClick={() => setEditing(img.current?.naturalWidth ? shownPosition(img.current) : 0.5)}><Move size={13} /> 调整位置</Button>
              <MediaPicker draft={draft} field={SYS.cover} label="更换封面" />
            </>}
      </div>
    </div>
  )
}

/** Icon above the title, plus quiet "add icon / add cover" actions while either is missing. */
export function PageIconAndActions({ draft }: { draft: Draft }) {
  const props = draft.draft.props ?? {}
  const icon = typeof props[SYS.icon] === 'string' ? props[SYS.icon] as string : ''
  const cover = typeof props[SYS.cover] === 'string' ? props[SYS.cover] as string : ''
  return (
    <div className="group/media">
      {icon && <div className="mb-2"><MediaPicker draft={draft} field={SYS.icon} trigger={<NodeIcon node={{ icon, kind: draft.data?.page.kind ?? 'page', contentModel: contentModelOf(props) }} size={56} />} /></div>}
      {(!icon || !cover) && (
        <div className="flex gap-1 -ml-2 mb-1 text-muted opacity-0 group-hover/media:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100 transition">
          {!icon && <MediaPicker draft={draft} field={SYS.icon} label="添加图标" />}
          {!cover && <MediaPicker draft={draft} field={SYS.cover} label="添加封面" />}
        </div>
      )}
    </div>
  )
}

function MediaPicker({ draft, field, label, trigger }: { draft: Draft, field: typeof SYS.icon | typeof SYS.cover, label?: string, trigger?: React.ReactNode }) {
  const value = (draft.draft.props ?? {})[field]
  const set = (v: string | null) => {
    const props: Props = { ...(draft.draft.props ?? {}) }
    if (v) props[field] = v
    else delete props[field]
    if (field === SYS.cover) delete props[SYS.coverPosition]
    draft.update('props', props)
    if (field === SYS.icon) setLocalIcon(draft.data!.page.id, v)
  }
  return <MediaPopover kind={field === SYS.icon ? 'icon' : 'cover'} value={typeof value === 'string' ? value : null} onChange={set}
    label={label} trigger={trigger} align={label === '更换封面' ? 'right' : 'left'} />
}

/**
 * Pick an icon (emoji, image URL, upload or a picture of the library, which can be cropped) or a cover (the same without
 * emoji and cropping). Shared by pages and anything else with an icon, so they all offer the same choices.
 * The windows it opens are beside the popover, which closes for them: inside it they would go when it does.
 */
export function MediaPopover({ kind, value, onChange, label, trigger, align = 'left', disabled }: {
  kind: 'icon' | 'cover'
  value: string | null
  onChange: (v: string | null) => void | Promise<void>
  /** A text button; or `trigger`, a custom element (the current icon) that opens the picker. */
  label?: string
  trigger?: React.ReactNode
  align?: 'left' | 'right'
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const [picking, setPicking] = useState(false)
  const [cropping, setCropping] = useState<string | null>(null)
  const isIcon = kind === 'icon'
  const current = isIcon && value ? fileIdOf(value) : null
  const currentMime = useImageSize(open ? current : null)?.mime
  const set = async (v: string | null) => {
    setError('')
    try { await onChange(v) } catch (e) { setError(e instanceof Error ? e.message : '保存失败'); return }
    setOpen(false)
    setText('')
  }
  const crop = (ref: string) => { setOpen(false); setCropping(ref) }
  const choose = async (f: { id: string, name: string, mime: string }) => {
    setPicking(false)
    if (isIcon && canCrop(f.mime)) crop(fileRef(f))
    else await set(fileRef(f))
  }
  const upload = async (f: File | undefined) => {
    if (!f) return
    setBusy(true)
    setError('')
    try { await choose(await uploadFile(f)) } catch (e) { setError(e instanceof Error ? e.message : '上传失败') } finally { setBusy(false) }
  }
  const submitText = () => {
    const v = text.trim()
    if (!v) return
    const problem = isIcon ? iconProblem(v) : coverProblem(v)
    if (problem) { setError(problem); return }
    void set(v)
  }
  return (
    <div className="relative inline-block">
      {trigger
        ? <button disabled={disabled} onClick={() => setOpen(true)} title="更换图标" className="rounded-lg enabled:hover:bg-sunken p-1 -m-1">{trigger}</button>
        : <Button size="sm" disabled={disabled} onClick={() => setOpen(true)} className={cx(!isIcon && label === '更换封面' && 'bg-surface/90 backdrop-blur')}>
            {isIcon ? <Smile size={14} /> : <ImagePlus size={14} />} {label}
          </Button>}
      <MediaPanel kind={kind} value={value} open={open} onClose={() => setOpen(false)} align={align} busy={busy} error={error} onPick={set} onFile={upload}>
        <div className="flex gap-1.5">
          <input autoFocus value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') submitText() }}
            placeholder="图片地址 https://…"
            className="flex-1 min-w-0 h-8 rounded-md bg-sunken px-2.5 text-sm outline-none" />
          <Button size="sm" variant="solid" onClick={submitText}>{isIcon ? '确定' : <Link2 size={14} />}</Button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => { setError(''); setOpen(false); setPicking(true) }}><Images size={14} /> 从图库选</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => fileInput.current?.click()}>{busy ? <Spinner /> : <ImagePlus size={14} />} 上传图片</Button>
          {currentMime && canCrop(currentMime) && <Button size="sm" variant="outline" disabled={busy} onClick={() => crop(value!)}><Crop size={14} /> 裁切</Button>}
          {!isIcon && value !== null && <Button size="sm" variant="danger" onClick={() => void set(null)}><Trash2 size={13} /> 移除</Button>}
        </div>
        {error && <div className="text-xs text-danger">{error}</div>}
        <input ref={fileInput} type="file" accept="image/*" hidden onChange={e => { void upload(e.target.files?.[0]); e.target.value = '' }} />
      </MediaPanel>
      <FilePicker images single title={isIcon ? '从图库选图标' : '从图库选封面'} open={picking} onClose={() => setPicking(false)}
        onPick={f => void choose(f)} onUpload={async ([f]) => choose(await uploadFile(f))} />
      <Modal open={!!cropping} onClose={() => setCropping(null)} title="裁切图标">
        {cropping && <IconCrop icon={cropping} onPick={async ref => { await onChange(ref); setCropping(null) }} onCancel={() => setCropping(null)} />}
      </Modal>
    </div>
  )
}
