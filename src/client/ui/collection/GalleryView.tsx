import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Images } from 'lucide-react'
import type { ViewRow } from '../../api'
import { columnValue, columnsOf, galleryCover } from '@/shared/view'
import { SYS, SYS_IMAGES, type CollectionSchema, type ViewDef } from '@/shared/model'
import { PropValueView } from '../props/PropEditor'
import { PageIcon } from '../doc/PageMedia'
import { cx, useMediaQuery } from '../primitives'
import { draggedId, endDrag, registerTouchDrop, startDrag, touchDragProps } from '../dnd'
import { usePageLink } from '../peek'

const DRAG_KIND = 'row'

export function GalleryView({ rows, schema, view, onMove }: {
  rows: ViewRow[], schema: CollectionSchema, view: ViewDef
  /** Present only when manual order applies (no sorts). */
  onMove?: (id: string, target: string, side: 'before' | 'after') => void
}) {
  const pageLink = usePageLink()
  // Touch browsers turn a long press into a native drag; keep long press for scrolling and context.
  const coarse = useMediaQuery('(pointer: coarse)')
  const [over, setOver] = useState<{ id: string, side: 'before' | 'after' } | null>(null)
  useEffect(() => {
    if (!onMove || !coarse) return
    return registerTouchDrop(DRAG_KIND, {
      zone: (el, x) => { const r = el.getBoundingClientRect(); return x - r.left < r.width / 2 ? 'before' : 'after' },
      over: (target, zone) => setOver(target && zone ? { id: target, side: zone as 'before' | 'after' } : null),
      drop: (dragged, target, zone) => onMove(dragged, target, zone as 'before' | 'after'),
    })
  }, [onMove, coarse])
  const counted = view.columns.includes(SYS_IMAGES)
  const defs = columnsOf(view, schema).filter(d => d.type !== 'files' && d.id !== SYS_IMAGES).slice(0, 3)
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-3 sm:gap-4 pt-3">
      {rows.map(r => {
        const { url, position } = galleryCover(view, r)
        const icon = typeof r.props[SYS.icon] === 'string' ? r.props[SYS.icon] as string : null
        return (
          <Link key={r.id} {...pageLink(r.id)}
            draggable={!!onMove && !coarse}
            data-drop-kind={DRAG_KIND} data-drop-id={r.id}
            {...(onMove && coarse ? touchDragProps(DRAG_KIND, r.id) : {})}
            onDragStart={e => startDrag(e, DRAG_KIND, r.id)}
            onDragEnd={() => { endDrag(); setOver(null) }}
            onDragOver={onMove && (e => {
              const dragged = draggedId(DRAG_KIND)
              if (!dragged || dragged === r.id) return
              e.preventDefault()
              const rect = e.currentTarget.getBoundingClientRect()
              const side = e.clientX - rect.left < rect.width / 2 ? 'before' : 'after'
              if (over?.id !== r.id || over.side !== side) setOver({ id: r.id, side })
            })}
            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(o => o?.id === r.id ? null : o) }}
            onDrop={onMove && (e => {
              e.preventDefault()
              const dragged = draggedId(DRAG_KIND)
              if (dragged && over) onMove(dragged, over.id, over.side)
              setOver(null)
            })}
            className={cx('flex flex-col text-left rounded-lg border border-line bg-surface overflow-hidden hover:border-line-strong hover:shadow-sm transition',
              over?.id === r.id && (over.side === 'before' ? 'shadow-[-3px_0_0_var(--myo-accent)]' : 'shadow-[3px_0_0_var(--myo-accent)]'))}>
            <div className="relative aspect-[4/5] [container-type:size] bg-sunken flex items-center justify-center overflow-hidden">
              {url
                ? <img src={url} alt="" draggable={false} className="w-full h-full object-cover" style={{ objectPosition: position }} loading="lazy" />
                : <span className="font-serif text-3xl text-muted/40">{(r.title || '?').slice(0, 1)}</span>}
              {counted && r.images > 1 && (
                <span title={`${r.images} 张图`} className="absolute top-1.5 right-1.5 inline-flex items-center gap-1 h-5 px-1.5 rounded-full bg-black/55 text-white text-[11.5px] font-medium tabular-nums">
                  <Images size={12} />{r.images}
                </span>
              )}
            </div>
            <div className="px-3 py-2.5">
              <div className="font-medium text-[14px] truncate flex items-center gap-1.5"><PageIcon icon={icon} size={15} />{r.title || <span className="text-muted">未命名</span>}</div>
              {defs.map(d => (
                <div key={d.id} className="text-[12.5px] text-ink-soft truncate mt-0.5 flex items-center gap-1.5">
                  <PropValueView def={d} value={columnValue(r, d.id)} compact />
                </div>
              ))}
            </div>
          </Link>
        )
      })}
      {!rows.length && <div className="text-sm text-muted py-6">没有内容</div>}
    </div>
  )
}
