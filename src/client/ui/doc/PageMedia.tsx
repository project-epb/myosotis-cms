import { useRef, useState } from 'react'
import { ImagePlus, Smile, Trash2, Link2 } from 'lucide-react'
import { SYS, isImageRef, refUrl, type Props } from '@/shared/model'
import { uploadFile } from '../../api'
import type { Draft } from '../PageRoute'
import { setLocalIcon } from '../../store'
import { Button, Popover, Spinner, cx } from '../primitives'

const fileUrl = (id: string) => `/files/${id}`

/** A page icon: emoji text, or an image (`file:<id>` or URL). Renders nothing for an empty value. */
export function PageIcon({ icon, size = 16, className }: { icon: string | null | undefined, size?: number, className?: string }) {
  if (!icon) return null
  if (isImageRef(icon)) {
    return <img src={refUrl(icon, fileUrl)} alt="" className={cx('shrink-0 object-contain rounded-[3px]', className)} style={{ width: size, height: size }} />
  }
  return <span className={cx('shrink-0 inline-flex items-center justify-center leading-none', className)} style={{ width: size, height: size, fontSize: size * 0.9 }}>{icon}</span>
}

/** Full-width cover banner above the page; hover to change or remove. */
export function PageCover({ draft }: { draft: Draft }) {
  const props = draft.draft.props ?? {}
  const cover = typeof props[SYS.cover] === 'string' ? props[SYS.cover] as string : ''
  if (!cover || !isImageRef(cover)) return null
  return (
    <div className="group relative h-40 sm:h-56 w-full overflow-hidden bg-sunken">
      <img src={refUrl(cover, fileUrl)} alt="" className="w-full h-full object-cover" />
      <div className="absolute right-3 bottom-3 opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100 transition">
        <MediaPicker draft={draft} field={SYS.cover} label="更换封面" />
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
      {icon && <div className="mb-2"><MediaPicker draft={draft} field={SYS.icon} trigger={<PageIcon icon={icon} size={56} />} /></div>}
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
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const isIcon = field === SYS.icon
  const set = (v: string | null) => {
    const props: Props = { ...(draft.draft.props ?? {}) }
    if (v) props[field] = v
    else delete props[field]
    draft.update('props', props)
    if (isIcon) setLocalIcon(draft.data!.page.id, v)
    setOpen(false)
    setText('')
  }
  const upload = async (f: File | undefined) => {
    if (!f) return
    setBusy(true)
    setError('')
    try { set(`file:${(await uploadFile(f)).id}`) } catch (e) { setError(e instanceof Error ? e.message : '上传失败') } finally { setBusy(false) }
  }
  const submitText = () => {
    const v = text.trim()
    if (!v) return
    if (!isIcon && !/^https?:\/\//.test(v)) { setError('请填写图片地址'); return }
    set(v)
  }
  return (
    <div className="relative inline-block">
      {trigger
        ? <button onClick={() => setOpen(true)} title="更换图标" className="rounded-lg hover:bg-sunken p-1 -m-1">{trigger}</button>
        : <Button size="sm" onClick={() => setOpen(true)} className={cx(!isIcon && label === '更换封面' && 'bg-surface/90 backdrop-blur')}>
            {isIcon ? <Smile size={14} /> : <ImagePlus size={14} />} {label}
          </Button>}
      <Popover open={open} onClose={() => setOpen(false)} align={label === '更换封面' ? 'right' : 'left'} className={cx('w-72 p-2 space-y-2')}>
        <div className="flex gap-1.5">
          <input autoFocus value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') submitText() }}
            placeholder={isIcon ? '输入一个 emoji 或图片地址' : '图片地址 https://…'}
            className="flex-1 min-w-0 h-8 rounded-md bg-sunken px-2.5 text-sm outline-none" />
          <Button size="sm" variant="solid" onClick={submitText}>{isIcon ? '确定' : <Link2 size={14} />}</Button>
        </div>
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => fileInput.current?.click()}>{busy ? <Spinner /> : <ImagePlus size={14} />} 上传图片</Button>
          {(draft.draft.props ?? {})[field] !== undefined && <Button size="sm" variant="danger" onClick={() => set(null)}><Trash2 size={13} /> 移除</Button>}
        </div>
        {error && <div className="text-xs text-danger">{error}</div>}
        <input ref={fileInput} type="file" accept="image/*" hidden onChange={e => { void upload(e.target.files?.[0]); e.target.value = '' }} />
      </Popover>
    </div>
  )
}
