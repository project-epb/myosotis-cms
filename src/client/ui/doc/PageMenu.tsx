import { useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { AppWindow, Check, Copy, CopyPlus, Download, ExternalLink, FolderInput, Import, Link2, PanelRight, Trash2, Waypoints } from 'lucide-react'
import { api } from '../../api'
import { staleAll } from '../../pageCache'
import { hasUnsavedFields } from '../../draft'
import { meNow } from '../../me'
import { usePrefs } from '../../prefs'
import { bodyTypedHere } from '../../room'
import { deletedHere, moveHere, nodeOf, useNode, useWorkspaces } from '../../store'
import { newPage, useUnsent } from '../../newPages'
import { isUnsent } from '../../newPageRules'
import { CopyPanel, ExportPanel } from '../CopyPage'
import { askDiscard, askExport, pickPlace } from '../NewPages'
import { PagePicker } from '../PagePicker'
import { PEEK_PARAM, PEEK_QUERY, usePageLink } from '../peek'
import { Button, Modal, Popover, Spinner, cx, useMediaQuery, useOnce } from '../primitives'
import { ShareDialog } from './ShareDialog'

export function MenuItem({ icon, danger, onClick, children }: { icon: ReactNode, danger?: boolean, onClick: () => void, children: ReactNode }) {
  return <button type="button" role="menuitem" onClick={onClick} className={cx('w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-sunken text-sm text-left', danger && 'text-danger')}>{icon} {children}</button>
}

export interface MenuPage { id: string, parentId: string | null, workspaceId: string, title: string }

/**
 * What can be done with a page: the ⋯ of its own top bar and the menu of its row in the tree. Opens under the
 * element it is rendered in. Keep it mounted after it closes: the dialogs it leads to live in it.
 */
export function PageMenu({ page, open, onClose, align, ways, onMoved, children }: {
  page: MenuPage, open: boolean, onClose: () => void, align?: 'left' | 'right'
  /** Offer the ways to open the page, where it is not open already. */
  ways?: boolean
  onMoved?: () => Promise<unknown>
  /** Items only the open page can have. */
  children?: ReactNode
}) {
  const unsent = !!useUnsent(page.id)
  const [dialog, setDialog] = useState<'share' | 'move' | 'copy' | 'export' | 'delete' | null>(null)
  const [working, setWorking] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const pageLink = usePageLink()
  const { peekMode } = usePrefs()
  const wide = useMediaQuery(PEEK_QUERY)
  // Not known yet: offered, and the server decides.
  const node = useNode(page.id), full = (node?.access ?? 3) >= 3
  // Importing is for the workspace's members and owners.
  const canImport = useWorkspaces().some(w => w.id === page.workspaceId && w.role !== 'guest')
  const then = (act: () => void) => () => { onClose(); act() }
  const show = (d: typeof dialog) => then(() => { setError(''); setDialog(d) })
  const copyLink = () => {
    void navigator.clipboard.writeText(`${location.origin}/p/${page.id}`)
    setCopied(true)
    setTimeout(() => { onClose(); setCopied(false) }, 700)
  }

  /** `ifBlank`: only a page never touched since it was created, which skips the trash; false when it is any other. */
  const deletePage = async (ifBlank: boolean) => {
    // Its subpages go with it. Read before the tree forgets who was under whom.
    const gone = (id: string | null | undefined) => { for (let at = id; at; at = nodeOf(at)?.parentId) if (at === page.id) return true; return false }
    const params = new URLSearchParams(search)
    const underneath = gone(/^\/p\/([^/]+)/.exec(pathname)?.[1]), beside = gone(params.get(PEEK_PARAM))
    const { deleted, discarded } = await api<{ deleted: string[], discarded: boolean }>(`/api/pages/${page.id}${ifBlank ? '?if=blank' : ''}`, { method: 'DELETE' })
    if (ifBlank && !discarded) return false
    setDialog(null)
    // Before the tree forgets it: the open page also hears that it is gone, and would say so for a moment.
    if (underneath) navigate(page.parentId ? `/p/${page.parentId}` : '/')
    else if (beside) { params.delete(PEEK_PARAM); navigate({ pathname, search: params.toString() }, { replace: true }) }
    deletedHere(page.id, page.parentId, deleted.length - 1)
    return true
  }
  const [remove, removing] = useOnce(async () => {
    try { await deletePage(false) } catch (e) { setError(e instanceof Error ? e.message : '删除失败') }
  })
  /** Deletes a page nobody touched right away; asks about any other. */
  const [askRemove] = useOnce(async () => {
    const node = nodeOf(page.id), me = meNow()
    if (me && !page.title && !node?.title && !node?.icon && !node?.bodyLen && !node?.children) {
      try {
        // What was typed here a moment ago may not have reached the server, which would find the page empty.
        if (!await hasUnsavedFields(page.id) && !await bodyTypedHere(me.id, page.id) && await deletePage(true)) return
      } catch { /* ask, and let the delete itself say what is wrong */ }
    }
    setError('')
    setDialog('delete')
  })
  const move = async (parentId: string | null) => {
    setDialog(null)
    await moveHere(page.id, { parentId })
    // Its ancestors, and what it inherits from them, are others now.
    staleAll()
    await onMoved?.()
  }

  return (
    <>
      <Popover open={open} onClose={onClose} align={align}>
        {ways && (
          <>
            {wide && peekMode !== 'page' && <MenuItem icon={peekMode === 'side' ? <PanelRight size={14} /> : <AppWindow size={14} />} onClick={then(() => pageLink(page.id).onClick())}>{peekMode === 'side' ? '在右侧打开' : '居中打开'}</MenuItem>}
            <MenuItem icon={<ExternalLink size={14} />} onClick={then(() => window.open(`/p/${page.id}`, '_blank', 'noopener'))}>新标签页打开</MenuItem>
            <div className="my-1 border-t border-line" />
          </>
        )}
        {unsent ? (
          // The rest needs the server to have it.
          <>
            <MenuItem icon={<FolderInput size={14} />} onClick={then(() => pickPlace(page.id))}>移动到…</MenuItem>
            <MenuItem icon={<Download size={14} />} onClick={then(() => askExport(page.id))}>导出…</MenuItem>
            <MenuItem icon={<Trash2 size={14} />} danger onClick={then(() => askDiscard(page.id))}>删除</MenuItem>
          </>
        ) : <>
        <MenuItem icon={copied ? <Check size={14} className="text-accent" /> : <Copy size={14} />} onClick={copyLink}>{copied ? '已复制' : '复制链接'}</MenuItem>
        {full && <MenuItem icon={<Link2 size={14} />} onClick={show('share')}>分享链接…</MenuItem>}
        <MenuItem icon={<Waypoints size={14} />} onClick={then(() => navigate(`/p/${page.id}/graph`))}>关系图</MenuItem>
        {children && <><div className="my-1 border-t border-line" />{children}</>}
        <div className="my-1 border-t border-line" />
        {full && <MenuItem icon={<FolderInput size={14} />} onClick={show('move')}>移动到…</MenuItem>}
        <MenuItem icon={<CopyPlus size={14} />} onClick={show('copy')}>复制到…</MenuItem>
        <MenuItem icon={<Download size={14} />} onClick={show('export')}>导出…</MenuItem>
        {canImport && <MenuItem icon={<Import size={14} />} onClick={then(() => navigate(`/settings/workspace/import?parent=${page.id}`))}>导入…</MenuItem>}
        {full && <MenuItem icon={<Trash2 size={14} />} danger onClick={then(() => void askRemove())}>删除</MenuItem>}
        </>}
      </Popover>
      <ShareDialog open={dialog === 'share'} pageId={page.id} collection={node?.kind === 'collection'} onClose={() => setDialog(null)} />
      <PagePicker open={dialog === 'move'} onClose={() => setDialog(null)} onPick={id => void move(id)} title={`移动「${page.title || '未命名'}」到…`} placeholder="搜索目标页面…" filter={n => n.id !== page.id && !isUnsent(newPage(n.id))} />
      <Modal open={dialog === 'copy'} onClose={() => { if (!working) setDialog(null) }} title={`复制「${page.title || '未命名'}」`}>
        <div className="px-5 pb-4"><CopyPanel id={page.id} onBusy={setWorking} onDone={() => setDialog(null)} /></div>
      </Modal>
      <Modal open={dialog === 'export'} onClose={() => { if (!working) setDialog(null) }} title={`导出「${page.title || '未命名'}」`}>
        <div className="px-5 pb-4"><ExportPanel id={page.id} onBusy={setWorking} onDone={() => setDialog(null)} /></div>
      </Modal>
      <Modal open={dialog === 'delete'} onClose={() => setDialog(null)} title={`删除「${page.title || '未命名'}」？`}>
        <div className="px-5 pb-4 text-sm text-ink-soft">子页面会一起删除。引用它的地方会显示为红链。</div>
        {error && <div role="alert" className="px-5 pb-4 text-sm text-danger">{error}</div>}
        <div className="px-5 pb-4 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setDialog(null)}>取消</Button>
          <Button variant="solid" className="bg-danger" disabled={removing} onClick={() => void remove()}>{removing && <Spinner />} 删除</Button>
        </div>
      </Modal>
    </>
  )
}
