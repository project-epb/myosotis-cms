import type { TypeEnvironment } from '../component-types/environment'
import workerUrl from './component-types.worker?worker&url'
import { onLive } from './live'

/** What an editor asks of the type environment; each is about the source sent along. */
export type Questions = Pick<TypeEnvironment, 'problems' | 'complete' | 'candidate' | 'hover' | 'definition' | 'signature'>

export type ToWorker = { type: 'open', pageId: string } | { type: 'refresh', ids: string[] | null }
  | { type: 'ask', id: number, source: string, question: keyof Questions, args: unknown[] }
export type FromWorker = { type: 'answer', id: number, answer: unknown } | { type: 'changed' }

interface Listener {
  /** Imported pages have been read, or changed: what was answered before may be different now. */
  changed(): void
  /** Hints are not available, and why; null once they are being loaded again. */
  failed(reason: string | null): void
}

/** The type environment of one open component editor, in a worker of its own (spec: 2026-12-27-component-types). */
export class ComponentTypes {
  private worker: Worker | null = null
  private waiting = new Map<number, (answer: any) => void>()
  private asked = 0
  private stale: Set<string> | null = new Set()
  private timer: ReturnType<typeof setTimeout> | undefined
  private offLive: () => void

  constructor(private pageId: string, private listener: Listener) {
    // A burst of saves counts as one, as for the components on screen (client/components.ts).
    this.offLive = onLive(m => {
      if (m.type === 'reconnect') this.stale = null
      else if (m.pageId) this.stale?.add(m.pageId)
      clearTimeout(this.timer)
      this.timer = setTimeout(() => {
        this.send({ type: 'refresh', ids: this.stale && [...this.stale] })
        this.stale = new Set()
      }, 300)
    })
    this.start()
  }

  /** Loads TypeScript; again, after it failed. */
  start() {
    this.listener.failed(null)
    const worker = this.worker = new Worker(workerUrl, { type: 'module' })
    worker.onmessage = ({ data: m }: MessageEvent<FromWorker>) => {
      if (m.type === 'changed') return this.listener.changed()
      this.waiting.get(m.id)?.(m.answer)
      this.waiting.delete(m.id)
    }
    // The worker answers for its own exceptions, so this is its script not arriving or not running.
    worker.onerror = () => {
      this.stop()
      void whyFailed().then(reason => { if (!this.worker) this.listener.failed(reason) })
    }
    this.send({ type: 'open', pageId: this.pageId })
  }

  /** Null when there is nothing to say, or nobody to ask. */
  ask<K extends keyof Questions>(source: string, question: K, ...args: Parameters<Questions[K]>): Promise<ReturnType<Questions[K]> | null> {
    if (!this.worker) return Promise.resolve(null)
    const id = ++this.asked
    return new Promise(resolve => {
      this.waiting.set(id, resolve)
      this.send({ type: 'ask', id, source, question, args })
    })
  }

  dispose() {
    this.offLive()
    clearTimeout(this.timer)
    this.stop()
    this.listener = { changed() {}, failed() {} }
  }

  private stop() {
    this.worker?.terminate()
    this.worker = null
    this.waiting.forEach(resolve => resolve(null))
    this.waiting.clear()
  }

  private send(m: ToWorker) { this.worker?.postMessage(m) }
}

/** The browser does not tell why a worker's script failed. After a deploy, an old address answers with the app's page. */
async function whyFailed() {
  if (!navigator.onLine) return '网络已断开'
  const res = await fetch(workerUrl, { method: 'HEAD', cache: 'no-store' }).catch(() => null)
  if (!res) return '需要的文件没有下载下来，可能是网络不稳'
  return !res.ok || res.headers.get('content-type')?.includes('html') ? '网站可能刚更新过，请刷新页面' : '浏览器没能运行它'
}
