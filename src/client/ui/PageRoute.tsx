import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { isPageId } from '@/shared/model'
import { resolveRef } from '../compose'
import { usePageDraft } from '../draft'
import { currentWorkspace, recordVisit, switchWorkspace, useCurrentWorkspace } from '../store'
import { DocPage } from './doc/DocPage'
import { CollectionPage } from './collection/CollectionPage'
import { PageSkeleton, useLoading } from './skeletons'
import { TRASH_PATH } from './settings/nav'

export function PageRoute() {
  const { id } = useParams()
  if (!isPageId(id!)) return <SlugRoute key={id} slug={id!} />
  return <PageView key={id} id={id!} />
}

/** `/p/<slug>` (a component's href()): the page of that slug in the current workspace, under its id. */
function SlugRoute({ slug }: { slug: string }) {
  const navigate = useNavigate()
  const [missing, setMissing] = useState(false)
  // A slug means a page of the current workspace: wait for it on a fresh load.
  const ws = useCurrentWorkspace()?.id
  useEffect(() => {
    if (!ws) return
    void resolveRef(slug).then(id => id ? navigate(`/p/${id}`, { replace: true }) : setMissing(true), () => setMissing(true))
  }, [slug, ws, navigate])
  return missing ? <div className="max-w-3xl mx-auto px-5 sm:px-10 pt-12 sm:pt-24 text-muted">页面不存在，或已被删除。</div> : null
}

/** One page, as a route or inside the side peek panel. */
export function PageView({ id }: { id: string }) {
  const draft = usePageDraft(id)
  const load = useLoading(!draft.data && !draft.notFound)
  useEffect(() => { if (id) recordVisit(id) }, [id])
  // A link into another workspace (a bookmark, a shared URL) brings its sidebar along.
  const ws = draft.data?.page.workspaceId
  useEffect(() => { if (ws && currentWorkspace() && ws !== currentWorkspace()) void switchWorkspace(ws) }, [ws])
  if (draft.notFound) return <div className="max-w-3xl mx-auto px-5 sm:px-10 pt-12 sm:pt-24 text-muted">页面不存在，或已被删除。</div>
  if (!draft.data) return load.skeleton ? <PageSkeleton /> : null
  if (draft.data.page.deletedAt) return <div className="max-w-3xl mx-auto px-5 sm:px-10 pt-12 sm:pt-24 text-muted">这个页面已被删除，可以在<Link to={TRASH_PATH} className="text-accent hover:underline">回收站</Link>里恢复。</div>
  return <div className={`min-h-full ${load.reveal}`}>{draft.data.page.kind === 'collection' ? <CollectionPage draft={draft} /> : <DocPage draft={draft} />}</div>
}

export type Draft = ReturnType<typeof usePageDraft>
