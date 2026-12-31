import { instanceNow } from './instance'
import { onLive } from './live'
import { componentRemounted } from './changes'
import { currentWorkspaceInfo } from './store'
import { enhanceCodeBlocks } from './ui/codeblocks'
import { enhanceGalleries, enhanceTabs, watchBodies } from '@/shared/widgets'

// The component runtime (src/components/runtime.tsx) is a separate ES module in public/; it is loaded only by a
// page that embeds a component.
interface Runtime {
  mountAll(container: Element): void
  unmountAll(container: Element): void
  stay(el: Element, content: string): void
  refresh(ids: string[] | null, onRemount?: (el: Element, changed: string[]) => void): void
  preview(el: HTMLElement, source: string, id: string): Promise<() => void>
}

const RUNTIME_URL = '/myo-components/runtime.js'
let runtime: Promise<Runtime> | undefined
export function loadRuntime(): Promise<Runtime> {
  // A full URL: Vite's dev server rewrites a path-only dynamic import (adds ?import), which public/ files refuse.
  return runtime ??= (import(/* @vite-ignore */ new URL(RUNTIME_URL, location.origin).href) as Promise<Runtime>)
    .then(r => { watchBodies(body => { enhanceCodeBlocks(body); enhanceTabs(body); enhanceGalleries(body) }); return r })
    .catch(e => { runtime = undefined; throw e })
}

// Components on screen follow their sources (spec: 2026-12-24-component-live-reload). A burst of saves counts as one.
let changed: Set<string> | null = new Set()
let timer: ReturnType<typeof setTimeout> | undefined
onLive(m => {
  if (!runtime) return
  if (m.type === 'reconnect') changed = null
  // A move changes what pages know of themselves (usePage), not what components are made from.
  else if (m.pageId && m.type !== 'tree') changed?.add(m.pageId)
  clearTimeout(timer)
  timer = setTimeout(() => {
    const ids = changed && [...changed]
    changed = new Set()
    void runtime?.then(r => r.refresh(ids, componentRemounted), () => {})
  }, 300)
})

/**
 * Tell the runtime which page the reader is on (useViewingPage). Call it right before mounting, with nothing awaited in
 * between: the page and its peek panel load together, and each would find the other's.
 */
export function setComponentPage(pageId: string) {
  const ws = currentWorkspaceInfo()
  const seg = ws ? encodeURIComponent(ws.alias ?? ws.id) : ''
  globalThis.__myo = {
    site: { name: ws?.name ?? '', url: ws ? `${location.origin}/s/${seg}` : location.origin },
    page: { id: pageId },
    pageHref: '/p/',
    safe: instanceNow().code.safe,
  }
}
