import type { Face } from '@/shared/model'
import { fileUrl } from '@/shared/model'
import { api, type FileRow } from './api'
import { readOnlyNow } from './readOnly'
import { applyImageSizes } from './imageSizes'

// Every picture is looked at once for a face, which then decides where it is cropped (spec: 2026-12-26-page-text): as it is
// uploaded here, and any other, one after another, while the admin is open and idle. The search runs in a worker.

export interface Question { n: number, source: Blob | string }
/** `face` null: not a picture this browser can read. `failed`: the network's fault, worth another try some day. */
export interface Answer { n: number, face?: Face | null, failed?: true }

let worker: Worker | null = null
let asked = 0
const waiting = new Map<number, { resolve: (face: Face | null) => void, reject: (e: unknown) => void }>()

function look(source: Blob | string): Promise<Face | null> {
  if (!worker) {
    worker = new Worker(new URL('./face/worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<Answer>) => {
      const w = waiting.get(e.data.n)
      waiting.delete(e.data.n)
      if (e.data.failed) w?.reject(new Error('could not look'))
      else w?.resolve(e.data.face ?? null)
    }
    worker.onerror = e => {
      worker = null
      waiting.forEach(w => w.reject(e))
      waiting.clear()
    }
  }
  const n = ++asked
  return new Promise((resolve, reject) => { waiting.set(n, { resolve, reject }); worker!.postMessage({ n, source } satisfies Question) })
}

const send = (workspace: string, id: string, face: Face) => api(`${workspace}/files/${id}/face`, { method: 'PUT', body: { face } })

/** Look at a picture while it uploads. Neither waits for the other, and nothing here can fail the upload. */
export function noteUpload(file: File, upload: Promise<FileRow>, workspace: string) {
  const found = look(file).catch(() => null)
  void upload.then(async row => {
    const know = (face: Face | null) => applyImageSizes([row.id], { [row.id]: { ...row, face } })
    know(row.face)
    if (row.face) return
    // A format only the server can read (HEIC) is left to its thumbnail, later.
    const face = await found
    if (!face) return
    know(face)
    await send(workspace, row.id, face)
  }).catch(() => {})
}

/** The next idle moment. The timeout is for a hidden tab: it gets no idle moments after a while, and would hold the lock in its sleep. */
const idle = () => new Promise<void>(done => 'requestIdleCallback' in window ? requestIdleCallback(() => done(), { timeout: 2000 }) : setTimeout(done, 1000))
/** Pictures in a row that could not be fetched before giving up until the admin opens again. */
const GIVE_UP = 3

/** True when there is nothing more to do, false when the tab was hidden first. */
async function fill(): Promise<boolean> {
  let failures = 0, before = ''
  for (;;) {
    await idle()
    if (document.hidden) return false
    // Nothing found could be kept; the next visit goes on.
    if (readOnlyNow()) return true
    const files = await api<{ id: string, workspaceId: string }[]>(`/api/files/unseen${before && `?before=${before}`}`)
    if (!files.length) return true
    for (const { id, workspaceId } of files) {
      await idle()
      if (document.hidden) return false
      try {
        // What cannot be read will not be readable next time either.
        await send(`/api/workspaces/${workspaceId}`, id, await look(fileUrl(id, 320)) ?? [])
        failures = 0
      } catch { if (++failures === GIVE_UP) return true }
    }
    before = files.at(-1)!.id
  }
}

let started = false
/** Look at the pictures nobody has looked at yet, in one visible tab at a time. Not on phones or a metered line: it downloads their thumbnails. */
export function fillFaces() {
  if (started || !matchMedia('(hover: hover)').matches || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return
  started = true
  let running = false, done = !navigator.locks
  const run = async () => {
    if (running) return
    running = true
    // Queues behind the tab that is at it, which leaves when it is done or hidden.
    try { while (!done && !document.hidden) done = await navigator.locks.request('fill-faces', fill) } catch { done = true }
    running = false
  }
  document.addEventListener('visibilitychange', () => void run())
  void run()
}
