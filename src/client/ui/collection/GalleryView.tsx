import { useNavigate } from 'react-router'
import type { ViewRow } from '../../api'
import { COVER_FROM_BODY, type CollectionSchema, type PropertyDef, type ViewDef } from '@/shared/model'
import { PropValueView } from '../props/PropEditor'

export function GalleryView({ rows, schema, view }: { rows: ViewRow[], schema: CollectionSchema, view: ViewDef }) {
  const navigate = useNavigate()
  const defs = view.columns.map(id => schema.properties.find(p => p.id === id)).filter((d): d is PropertyDef => !!d && d.type !== 'files').slice(0, 3)
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-4 pt-3">
      {rows.map(r => {
        const cover = view.cover === COVER_FROM_BODY ? r.coverFile : view.cover ? (r.props[view.cover] as string[] | undefined)?.[0] : undefined
        return (
          <button key={r.id} onClick={() => navigate(`/p/${r.id}`)}
            className="flex flex-col text-left rounded-lg border border-line bg-surface overflow-hidden hover:border-line-strong hover:shadow-sm transition">
            <div className="aspect-[4/5] bg-sunken flex items-center justify-center overflow-hidden">
              {cover
                ? <img src={`/files/${cover}`} alt="" className="w-full h-full object-cover object-top" loading="lazy" />
                : <span className="font-serif text-3xl text-muted/40">{(r.title || '?').slice(0, 1)}</span>}
            </div>
            <div className="px-3 py-2.5">
              <div className="font-medium text-[14px] truncate">{r.title || <span className="text-muted">未命名</span>}</div>
              {defs.map(d => (
                <div key={d.id} className="text-[12.5px] text-ink-soft truncate mt-0.5 flex items-center gap-1.5">
                  <PropValueView def={d} value={r.props[d.id]} compact />
                </div>
              ))}
            </div>
          </button>
        )
      })}
      {!rows.length && <div className="text-sm text-muted py-6">没有内容</div>}
    </div>
  )
}
