import { instanceNow } from './instance'
import { currentWorkspaceInfo, nodeOf } from './store'

// The component runtime (src/components/runtime.tsx) is a separate ES module in public/; it is loaded only by a
// page that embeds a component.
interface Runtime {
  mountAll(container: Element): void
  unmountAll(container: Element): void
  preview(el: HTMLElement, source: string): Promise<() => void>
}

const RUNTIME_URL = '/myo-components/runtime.js'
let runtime: Promise<Runtime> | undefined
export function loadRuntime(): Promise<Runtime> {
  // A full URL: Vite's dev server rewrites a path-only dynamic import (adds ?import), which public/ files refuse.
  return runtime ??= (import(/* @vite-ignore */ new URL(RUNTIME_URL, location.origin).href) as Promise<Runtime>).catch(e => { runtime = undefined; throw e })
}

/** Tell the runtime which page the reader is on (myocms:current-page) before mounting anything. */
export function setComponentPage(pageId: string) {
  const ws = currentWorkspaceInfo()
  const n = nodeOf(pageId)
  const seg = ws ? encodeURIComponent(ws.alias ?? ws.id) : ''
  globalThis.__myo = {
    site: { name: ws?.name ?? '', url: ws ? `${location.origin}/s/${seg}` : location.origin },
    page: { id: pageId, title: n?.title ?? '', slug: null },
    pageHref: '/p/',
    safe: instanceNow().code.safe,
  }
}
