import { AsyncLocalStorage } from 'node:async_hooks'
import type { ChangeMessage } from './hub'

// Core code (savePage, movePage…) has no env; the request's bindings travel here instead, so a change
// anywhere can tell the hub without threading env through every function.
interface LiveScope { hub: DurableObjectNamespace, rooms: DurableObjectNamespace, waitUntil(p: Promise<unknown>): void }
const scope = new AsyncLocalStorage<LiveScope>()

export const withLive = <T>(s: LiveScope, fn: () => Promise<T>) => scope.run(s, fn)
export const liveScope = () => scope.getStore()

/** Fire-and-forget: a lost notification only means a client refreshes a little later (or on reconnect). */
export function notifyChange(msg: ChangeMessage) {
  const s = scope.getStore()
  if (!s) return
  const stub = s.hub.get(s.hub.idFromName('hub'))
  s.waitUntil(stub.fetch('https://hub/notify', { method: 'POST', body: JSON.stringify(msg) }).catch(() => {}))
}
