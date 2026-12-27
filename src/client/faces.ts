import type { Face } from '@/shared/model'
import { fileUrl } from '@/shared/model'
import { api, type FileRow } from './api'
import { readOnlyNow } from './readOnly'
import { applyImageSizes } from './imageSizes'
import { Unplayable, addPoster, posterOf } from './previews'
import { asking } from './worker'

// Every picture is looked at once for a face, which then decides where it is cropped (spec: 2026-12-26-page-text): as it is
// uploaded here, and any other, one after another, while the admin is open and idle. The search runs in a worker.
// Videos that came without a cover get one in the same idle time (spec: 2026-12-28-client-thumbs).

export interface Question { source: Blob | string }

/** Null: not a picture this browser can read. A rejection is the network's fault, worth another try some day. */
const look = asking<Question, Face | null>(() => new Worker(new URL('./face/worker.ts', import.meta.url), { type: 'module' }))

const send = (workspace: string, id: string, face: Face) => api(`${workspace}/files/${id}/face`, { method: 'PUT', body: { face } })

/** Look at a picture, or its thumbnail, while it uploads. Neither waits for the other, and nothing here can fail the upload. */
export function noteUpload(file: Blob, upload: Promise<FileRow>, workspace: string) {
  const found = look({ source: file }).catch(() => null)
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
/** Files in a row that could not be fetched before giving up until the admin opens again. */
const GIVE_UP = 3

async function fillFace(workspace: string, id: string) {
  // What cannot be read will not be readable next time either.
  await send(workspace, id, await look({ source: fileUrl(id, 320) }) ?? [])
}

async function fillPoster(workspace: string, id: string) {
  const form = new FormData()
  try {
    addPoster(form, await posterOf(fileUrl(id), 60_000))
  } catch (e) {
    // A player says the same of a format it does not know and of an answer that is an error.
    if (!(e instanceof Unplayable) || !(await fetch(fileUrl(id), { headers: { range: 'bytes=0-0' } })).ok) throw e
    form.append('unreadable', '1')
  }
  await api(`${workspace}/files/${id}/poster`, { method: 'PUT', form })
}

/** True when there is nothing more to do, false when the tab was hidden first. */
const fill = async () => await fillAll('image', fillFace) && await fillAll('video', fillPoster)

async function fillAll(kind: 'image' | 'video', one: (workspace: string, id: string) => Promise<void>): Promise<boolean> {
  let failures = 0, before = ''
  for (;;) {
    await idle()
    if (document.hidden) return false
    // Nothing found could be kept; the next visit goes on.
    if (readOnlyNow()) return true
    const files = await api<{ id: string, workspaceId: string }[]>(`/api/files/unseen?kind=${kind}${before && `&before=${before}`}`)
    if (!files.length) return true
    for (const { id, workspaceId } of files) {
      await idle()
      if (document.hidden) return false
      try {
        await one(`/api/workspaces/${workspaceId}`, id)
        failures = 0
      } catch {
        // A hidden tab may be kept from loading.
        if (document.hidden) return false
        if (++failures === GIVE_UP) return true
      }
    }
    before = files.at(-1)!.id
  }
}

let started = false
/** Look at the files nobody has looked at yet, in one visible tab at a time. Not on phones or a metered line: it downloads thumbnails and parts of videos. */
export function fillFiles() {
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
