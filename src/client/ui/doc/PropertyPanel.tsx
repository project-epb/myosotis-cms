import { useState } from 'react'
import { EyeOff } from 'lucide-react'
import { PROP_TYPE_LABEL, type CollectionSchema } from '@/shared/model'
import type { Draft } from '../PageRoute'
import { PropEditor } from '../props/PropEditor'

export function PropertyPanel({ draft, collection }: { draft: Draft, collection: { id: string, title: string, schema: CollectionSchema | null } }) {
  const [, force] = useState(0)
  const [showEmpty, setShowEmpty] = useState(false)
  // Which props were empty when the page opened; fixed per mount so a field doesn't vanish while you clear it.
  const [initiallyEmpty] = useState(() => new Set((collection.schema?.properties ?? []).filter(d => isEmpty((draft.draft.props ?? {})[d.id])).map(d => d.id)))
  const props = draft.draft.props ?? {}
  const all = collection.schema?.properties ?? []
  if (!all.length) return null
  const defs = showEmpty ? all : all.filter(d => !initiallyEmpty.has(d.id))
  const hidden = all.length - defs.length
  return (
    <div className="mb-10 grid grid-cols-[6.5rem_1fr] sm:grid-cols-[9rem_1fr] gap-x-3 gap-y-0.5 text-[14px] border-y border-line py-3">
      {defs.map(def => (
        <div key={def.id} className="contents">
          <div className="flex items-start gap-1 py-1 text-muted truncate" title={`${def.name} · ${PROP_TYPE_LABEL[def.type]}${def.internal ? ' · 内部' : ''}`}>
            <span className="truncate">{def.name}</span>
            {def.internal && <EyeOff size={11} className="mt-1.5 shrink-0" />}
          </div>
          <div className="py-0.5 min-h-8 flex items-center min-w-0">
            <PropEditor def={def} value={props[def.id]} collectionId={collection.id} onSchemaChange={() => force(n => n + 1)}
              onChange={v => draft.update('props', { ...(draft.draft.props ?? {}), [def.id]: v })} />
          </div>
        </div>
      ))}
      {(hidden > 0 || showEmpty) && (
        <button onClick={() => setShowEmpty(v => !v)} className="col-span-2 text-left text-[13px] text-muted hover:text-ink py-1">
          {showEmpty ? '收起空属性' : `显示 ${hidden} 个空属性`}
        </button>
      )}
    </div>
  )
}

function isEmpty(v: unknown) {
  return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)
}
