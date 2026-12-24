import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { CssTarget } from '@/shared/css'
import { inSafeMode } from '@/shared/safe-mode'
import { api } from '../api'
import { useInstance } from '../instance'
import { staleAll } from '../pageCache'
import { bootCss, nodeOf, useCurrentWorkspace, useNode, useNodes } from '../store'
import type { Draft } from './PageRoute'

// Style pages in the admin (spec: 2026-12-24-css-pages). The compiler loads with the first one.

/**
 * Absolute boxes and overflow stay within the body (plus a little), so a slip in a sheet cannot cover the title, the
 * mode tabs or the bars. In layer `myo`: among !important rules the earlier layer wins, so a sheet cannot undo it.
 */
const contain = (target: CssTarget) => `@layer myo{${typeof target === 'string' ? '.admin-prose' : 'tree' in target ? `[data-myo-tree="${target.tree}"] .admin-prose` : `.admin-prose[data-myo-css~="${target.page}"]`}{position:relative!important;isolation:isolate!important;overflow:clip!important;overflow-clip-margin:1rem!important}}`

/** The compiled sheet; the last good one stands in while the source does not parse, so typing does not flicker. */
function Sheet({ css, target }: { css: string, target: 'bodies' | { page: string } }) {
  const [out, setOut] = useState('')
  const key = typeof target === 'string' ? target : target.page
  useEffect(() => {
    let live = true
    void import('@/shared/css').then(({ compileCss }) => {
      const r = compileCss(css, target)
      if (live && 'css' in r) setOut(r.css)
    })
    return () => { live = false }
  }, [css, key])
  return out ? createPortal(<style>{contain(target) + out}</style>, document.head) : null
}

/** Whether style pages load here: not switched off for the instance, and this browser is not in safe mode. */
const useStylesOn = () => useInstance().css && !inSafeMode()

/** The style pages a rendered body includes; its container names them in `data-myo-css`. */
export function IncludedStyles({ styles }: { styles: Map<string, string> }) {
  const on = useStylesOn()
  return on ? <>{[...styles].map(([id, css]) => <Sheet key={id} css={css} target={{ page: id }} />)}</> : null
}

/**
 * The styles set on a page and its ancestors, for the element carrying `data-myo-tree` with its id. One element holds
 * them all, in order. When one of the style pages is saved, the page is read again.
 */
export function PageStyles({ draft }: { draft: Draft }) {
  const on = useStylesOn()
  const { page, styles } = draft.data!
  const [out, setOut] = useState('')
  const key = styles.map(s => `${s.id}:${s.from}:${s.updatedAt}`).join()
  useEffect(() => {
    if (!on || !styles.length) { setOut(''); return }
    let live = true
    void import('@/shared/css').then(({ compileCss }) => {
      const sheets = styles.map((s, n) => compileCss(s.css, { tree: page.id, n })).map(r => 'css' in r ? r.css : '')
      if (live) setOut(sheets.join(''))
    })
    return () => { live = false }
  }, [on, page.id, key])
  useNodes(styles.map(s => s.id))
  const newest = styles.map(s => Math.max(s.updatedAt, nodeOf(s.id)?.updatedAt ?? 0)).join()
  const asked = useRef('')
  useEffect(() => {
    if (!on || newest === styles.map(s => s.updatedAt).join() || asked.current === newest) return
    const timer = setTimeout(() => { asked.current = newest; staleAll(); void draft.reload() }, 300)
    return () => clearTimeout(timer)
  }, [on, newest, key])
  return out ? createPortal(<style>{contain({ tree: page.id, n: 0 }) + out}</style>, document.head) : null
}

/** The current workspace's global CSS, reread when its page changes. */
export function WorkspaceStyle() {
  const on = useStylesOn()
  const ws = useCurrentWorkspace()
  const pageId = ws?.cssPageId ?? null
  const updatedAt = useNode(pageId)?.updatedAt
  const [css, setCss] = useState<string | null>(null)
  useEffect(() => {
    if (!on || !ws || !pageId) { setCss(null); return }
    const known = bootCss(pageId, updatedAt)
    if (known) { setCss(known.css); return }
    let live = true
    void api<{ css: string | null }>(`/api/workspaces/${ws.id}/css`).then(r => { if (live) setCss(r.css) }, () => {})
    return () => { live = false }
  }, [on, ws?.id, pageId, updatedAt])
  return css ? <Sheet key={pageId} css={css} target="bodies" /> : null
}
