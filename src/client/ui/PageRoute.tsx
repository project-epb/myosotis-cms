import { useEffect } from 'react'
import { Link, useParams } from 'react-router'
import { usePageDraft } from '../draft'
import { opensLocally, useUnsent } from '../newPages'
import { NotYetOpen } from './NewPages'
import { currentWorkspace, recordVisit, switchWorkspace, useWorkspaces } from '../store'
import { DocPage } from './doc/DocPage'
import { CollectionPage } from './collection/CollectionPage'
import { PageSkeleton, useLoading } from './skeletons'
import { TRASH_PATH } from './settings/nav'

export function PageRoute() {
  const { id } = useParams()
  return <PageView key={id} id={id!} />
}

/** One page, as a route or inside the side peek panel. */
export function PageView({ id }: { id: string }) {
  const draft = usePageDraft(id)
  const unsent = useUnsent(id), waits = !!unsent && !opensLocally(unsent)
  const load = useLoading(!draft.data && !draft.notFound && !waits)
  useEffect(() => { if (id) recordVisit(id) }, [id])
  // A link into another workspace (a bookmark, a shared URL) brings its sidebar along.
  // Not a page the server refused: its workspace may be gone, and the way out of there is the current one.
  const visible = useWorkspaces().some(w => w.id === unsent?.workspaceId)
  const ws = unsent && (unsent.state === 'local' || !visible) ? undefined : draft.data?.page.workspaceId
  useEffect(() => { if (ws && currentWorkspace() && ws !== currentWorkspace()) void switchWorkspace(ws) }, [ws])
  if (waits) return <NotYetOpen id={id} />
  if (draft.notFound) return <div className="max-w-3xl mx-auto px-5 sm:px-10 pt-12 sm:pt-24 text-muted">页面不存在，或已被删除。</div>
  if (!draft.data) return load.skeleton ? <PageSkeleton /> : null
  if (draft.data.page.deletedAt) return <div className="max-w-3xl mx-auto px-5 sm:px-10 pt-12 sm:pt-24 text-muted">这个页面已被删除，可以在<Link to={TRASH_PATH} className="text-accent hover:underline">回收站</Link>里恢复。</div>
  return <div className={`min-h-full ${load.reveal}`}>{draft.data.page.kind === 'collection' ? <CollectionPage draft={draft} /> : <DocPage draft={draft} />}</div>
}

export type Draft = ReturnType<typeof usePageDraft>
