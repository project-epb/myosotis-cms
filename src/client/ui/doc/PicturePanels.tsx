import { useState, type ReactNode } from 'react'
import { Images, Trash2, Ungroup } from 'lucide-react'
import { AUTOPLAY, GALLERY_HEIGHT, GALLERY_MODES, imageWidth, type GallerySettings, type ImageSettings } from '@/shared/gallery'
import { MODE_NAMES } from '@/shared/gallery-edit'
import { fileUrl } from '@/shared/model'
import { Button, cx } from '../primitives'
import { ChipPanel, field } from './ChipPanel'
import type { GalleryClick, ImageClick } from './MarkdownEditor'

function Choice<T extends string>({ label, options, value, onChange, disabled }: { label: string, options: [T, string][], value: T, onChange: (v: T) => void, disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-md border border-line p-0.5 text-xs">
      {options.map(([v, name]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} disabled={disabled} onClick={() => onChange(v)}
          className={cx('flex-1 h-7 sm:h-6 rounded', value === v ? 'bg-sunken text-ink font-medium' : 'text-muted enabled:hover:text-ink disabled:opacity-40')}>{name}</button>
      ))}
    </div>
  )
}
const Row = ({ name, children }: { name: string, children: ReactNode }) => <label className="block space-y-1"><span className="text-xs text-muted">{name}</span>{children}</label>

/** The panel of a gallery's chip. Every way out but 「取消」 keeps what was set, as for an include. */
export function GalleryPanel({ gallery, canWrite, onClose, onSave, onDelete, onUnwrap }: {
  gallery: GalleryClick
  canWrite: boolean
  onClose: () => void
  onSave: (next: GallerySettings) => void
  onDelete: () => void
  onUnwrap: () => void
}) {
  const was = gallery.settings
  const [mode, setMode] = useState(was.mode)
  const [height, setHeight] = useState(was.height === GALLERY_HEIGHT ? '' : String(was.height))
  const [perrow, setPerrow] = useState(was.perrow ? String(was.perrow) : '')
  const [autoplay, setAutoplay] = useState(was.autoplay !== null)
  const [seconds, setSeconds] = useState(was.autoplay && was.autoplay !== AUTOPLAY ? String(was.autoplay) : '')
  const [caption, setCaption] = useState(was.caption)
  const number = (text: string, min: number, max: number) => /^\d+$/.test(text.trim()) && Number(text) > 0 ? Math.min(max, Math.max(min, Number(text))) : null
  const next: GallerySettings = { mode, height: number(height, 60, 800) ?? GALLERY_HEIGHT, perrow: number(perrow, 1, 8), autoplay: autoplay ? number(seconds, 1, 60) ?? AUTOPLAY : null, caption: caption.trim() }
  const changed = canWrite && JSON.stringify(next) !== JSON.stringify(was)
  const leave = () => changed ? onSave(next) : onClose()
  return (
    <ChipPanel at={gallery} label="图集的设置" onLeave={leave}>
      <div className="flex items-center gap-2 px-3 pt-2.5 pb-2 border-b border-line text-sm font-medium"><Images size={15} className="text-muted" /> 图集</div>
      <form className="p-3 space-y-3" onSubmit={e => { e.preventDefault(); leave() }}>
        <Choice label="排法" options={GALLERY_MODES.map(m => [m, MODE_NAMES[m]])} value={mode} onChange={setMode} disabled={!canWrite} />
        {mode !== 'slideshow' && mode !== 'strip' && (
          <Row name={mode === 'waterfall' ? '几列' : '每行几张'}><input type="number" min={1} max={8} inputMode="numeric" disabled={!canWrite} value={perrow} placeholder="自动" onChange={e => setPerrow(e.target.value)} className={field} /></Row>
        )}
        {(mode === 'packed' || mode === 'traditional' || mode === 'strip') && (
          <Row name={mode === 'packed' ? '行高（像素）' : '图片高度（像素）'}>
            {mode === 'packed' && next.perrow
              // Kept in the source, but nothing follows it now.
              ? <input disabled placeholder="由每行几张决定" className={cx(field, 'opacity-60')} />
              : <input type="number" min={60} max={800} inputMode="numeric" disabled={!canWrite} value={height} placeholder={String(GALLERY_HEIGHT)} onChange={e => setHeight(e.target.value)} className={field} />}
          </Row>
        )}
        {mode === 'slideshow' && (
          <div className="flex items-center gap-2 h-8 text-xs text-muted">
            <label className="flex items-center gap-1.5"><input type="checkbox" disabled={!canWrite} checked={autoplay} onChange={e => setAutoplay(e.target.checked)} /> 自动播放</label>
            {autoplay && <label className="flex items-center gap-1.5 ml-auto">每张停留 <input type="number" min={1} max={60} inputMode="numeric" disabled={!canWrite} value={seconds} placeholder={String(AUTOPLAY)} onChange={e => setSeconds(e.target.value)} className={cx(field, 'w-16!')} /> 秒</label>}
          </div>
        )}
        <Row name="标题"><input disabled={!canWrite} value={caption} placeholder="选填" onChange={e => setCaption(e.target.value)} className={field} /></Row>
        {canWrite && (
          <div className="flex items-center gap-1 pt-1">
            <Button size="sm" type="button" title="连同里面的图片一起删除" onClick={onDelete} className="text-danger"><Trash2 size={14} /> 删除</Button>
            <Button size="sm" type="button" title="只去掉图集，图片留下" onClick={onUnwrap}><Ungroup size={14} /> 拆开</Button>
            <span className="flex-1" />
            <Button size="sm" type="button" onClick={onClose}>取消</Button>
            <Button size="sm" variant="solid" type="submit">保存</Button>
          </div>
        )}
      </form>
    </ChipPanel>
  )
}

const WIDTHS: [string, string][] = [['25%', '小'], ['50%', '中'], ['', '不限'], ['own', '自定义']]

/** The panel of an image's preview; in a gallery, which sets sizes itself, only its description. */
export function ImagePanel({ image, onClose, onSave }: { image: ImageClick, onClose: () => void, onSave: (next: ImageSettings & { alt: string }) => void }) {
  const [size, setSize] = useState(() => image.width === null ? '' : WIDTHS.some(([v]) => v === image.width) ? image.width : 'own')
  const [own, setOwn] = useState(image.width ?? '')
  const [align, setAlign] = useState(image.align)
  const [alt, setAlt] = useState(image.alt)
  const width = size === 'own' ? imageWidth(own) : size || null
  const wrong = size === 'own' && !!own.trim() && width === null
  const changed = !wrong && (width !== image.width || align !== image.align || alt.trim() !== image.alt.trim())
  const leave = () => changed ? onSave({ width, align, alt }) : onClose()
  return (
    <ChipPanel at={image} label="图片的设置" onLeave={leave}>
      <form className="p-3 space-y-3" onSubmit={e => { e.preventDefault(); if (!wrong) leave() }}>
        {!image.inGallery && (
          <>
            <div className="space-y-1.5">
              <Choice label="大小" options={WIDTHS} value={size} onChange={v => { setSize(v); if (v === 'own') setOwn(o => o || size || '40%') }} />
              {size === 'own' && <input autoFocus aria-label="自定义宽度" value={own} placeholder="40% 或 300" onChange={e => setOwn(e.target.value)} className={field} />}
              {wrong && <p className="text-xs text-danger">写成百分比（40%）或像素数（300）</p>}
            </div>
            <Choice label="位置" options={[['left', '靠左'], ['center', '居中'], ['right', '靠右']]} value={align} onChange={setAlign} />
          </>
        )}
        <Row name="说明文字"><input value={alt} placeholder="选填" onChange={e => setAlt(e.target.value)} className={field} /></Row>
        <div className="flex items-center gap-1.5 pt-1">
          <a href={fileUrl(image.id)} target="_blank" rel="noopener" className="text-xs text-muted hover:text-ink">查看原图</a>
          <span className="flex-1" />
          <Button size="sm" type="button" onClick={onClose}>取消</Button>
          <Button size="sm" variant="solid" type="submit" disabled={wrong}>保存</Button>
        </div>
      </form>
    </ChipPanel>
  )
}
