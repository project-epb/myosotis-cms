import type { SlotsPayload } from '@/shared/model'
import type { BodyEdit } from '../core/body'
import { HttpError, type SaveResult, type SlotShas } from '../core/pages'
import { liveScope } from './notify'

/** A body write handed to the page's room (room.ts), with the other slots that belong in the same revision. */
export interface RoomWrite {
  userId: string
  source: string
  /** Whole-body replacement, accepted only when `baseMain` is the room's current body. */
  markdown?: string
  baseMain?: string
  /** Find-and-replace on whatever the body is now. */
  edits?: BodyEdit[]
  slots?: Omit<SlotsPayload, 'main'>
  base?: SlotShas
  forceNew?: boolean
  comment?: string
  seal?: boolean
  /** Shown as the agent's cursor after its change. */
  cursorName?: string
}

export function roomStub(ns: DurableObjectNamespace, pageId: string) {
  return ns.get(ns.idFromName(pageId))
}

/** Whether nothing was ever typed into the page's body. What was typed and not yet saved is saved first. */
export async function bodyUntouched(pageId: string): Promise<boolean> {
  const rooms = liveScope()?.rooms
  if (!rooms) throw new Error('Asking about a body needs the page room binding in scope')
  const res = await roomStub(rooms, pageId).fetch('https://room/untouched', { method: 'POST', headers: { 'x-partykit-room': pageId } })
  return (await res.json<{ untouched: boolean }>()).untouched
}

export async function writeBody(pageId: string, w: RoomWrite): Promise<SaveResult> {
  const rooms = liveScope()?.rooms
  if (!rooms) throw new Error('Body writes need the page room binding in scope')
  const res = await roomStub(rooms, pageId).fetch('https://room/write', {
    method: 'POST', headers: { 'x-partykit-room': pageId }, body: JSON.stringify(w),
  })
  const out = await res.json<{ ok: true, result: SaveResult } | { ok: false, status: number, error: string, body?: unknown }>()
  if (!out.ok) throw new HttpError(out.status, out.error, out.body)
  return out.result
}
