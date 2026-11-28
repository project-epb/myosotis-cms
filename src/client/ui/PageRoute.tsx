import { useEffect } from 'react'
import { Link, useParams } from 'react-router'
import { usePageDraft } from '../draft'
import { recordVisit } from '../store'
import { DocPage } from './doc/DocPage'
import { CollectionPage } from './collection/CollectionPage'

export function PageRoute() {
  const { id } = useParams()
  return <PageInner key={id} id={id!} />
}

function PageInner({ id }: { id: string }) {
  const draft = usePageDraft(id)
  useEffect(() => { if (id) recordVisit(id) }, [id])
  if (draft.notFound) return <div className="max-w-3xl mx-auto px-5 sm:px-10 pt-12 sm:pt-24 text-muted">页面不存在，或已被删除。</div>
  if (!draft.data) return <div className="max-w-3xl mx-auto px-5 sm:px-10 pt-12 sm:pt-24 text-muted text-sm">加载中…</div>
  if (draft.data.page.deletedAt) return <div className="max-w-3xl mx-auto px-5 sm:px-10 pt-12 sm:pt-24 text-muted">这个页面已被删除，可以在<Link to="/trash" className="text-accent hover:underline">回收站</Link>里恢复。</div>
  return draft.data.page.kind === 'collection' ? <CollectionPage draft={draft} /> : <DocPage draft={draft} />
}

export type Draft = ReturnType<typeof usePageDraft>
