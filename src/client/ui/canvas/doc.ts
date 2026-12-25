import { useEffect, useMemo, useReducer, useRef } from 'react'
import * as Y from 'yjs'
import { canvasEdits, parseCanvas, type CanvasItem } from '@/shared/canvas'
import type { PageRoom } from '../../room'

export interface Change {
  add?: CanvasItem[]
  /** Fields to set, by id. They go onto the item as it is now, so whatever else changed about it meanwhile stays. */
  patch?: [id: string, fields: Partial<Record<string, unknown>>][]
  remove?: string[]
}
/** `step`: changes with the same name, one after another, are undone together. */
export type Edit = (change: Change, step?: string) => void

/** Undo takes back what this canvas wrote and nothing else (Yjs tells changes apart by this). */
const ORIGIN = 'canvas'

/** The items of a canvas page, live from its room, and the only way to change them: whole lines, one transaction. */
export function useCanvasDoc(room: PageRoom | null, saved: string) {
  const body = room?.ready ? room.value : saved
  // An unchanged item stays the same object, so its card is not drawn again.
  const known = useRef(new Map<string, { json: string, item: CanvasItem }>())
  const canvas = useMemo(() => {
    const { nodes, edges, problems } = parseCanvas(body), next: typeof known.current = new Map()
    const keep = <T extends CanvasItem>(item: T): T => {
      const json = JSON.stringify(item), was = known.current.get(item.id)
      const entry = was?.json === json ? was : { json, item }
      next.set(item.id, entry)
      return entry.item as T
    }
    const out = { nodes: nodes.map(keep), edges: edges.map(keep), problems }
    known.current = next
    return out
  }, [body])

  const text = room?.ready && room.canWrite ? room.text : null
  const [, update] = useReducer((n: number) => n + 1, 0)
  const history = useRef<Y.UndoManager | null>(null)
  const step = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!text) return
    // Steps are cut by hand below; time never merges two of them.
    const m = new Y.UndoManager(text, { trackedOrigins: new Set([ORIGIN]), captureTimeout: 1e9 })
    history.current = m
    m.on('stack-item-added', update)
    m.on('stack-item-popped', update)
    update()
    return () => { m.destroy(); history.current = null }
  }, [text])

  const actions = useMemo(() => {
    const edit: Edit = (change, name) => {
      if (!text) return
      const { nodes, edges } = parseCanvas(text.toString()), now = new Map<string, CanvasItem>([...nodes, ...edges].map(i => [i.id, i]))
      // An item someone else has deleted stays deleted.
      const patched = (change.patch ?? []).flatMap(([id, fields]) => {
        const item = now.get(id)
        // JSON.stringify drops a field set to undefined: that is how one is cleared.
        return item ? [{ ...item, ...fields } as CanvasItem] : []
      })
      const edits = canvasEdits(text.toString(), { put: [...patched, ...change.add ?? []], remove: change.remove })
      if (!edits.length) return
      if (!name || name !== step.current) history.current?.stopCapturing()
      step.current = name
      text.doc!.transact(() => {
        for (const e of edits) {
          if (e.remove) text.delete(e.at, e.remove)
          if (e.insert) text.insert(e.at, e.insert)
        }
      }, ORIGIN)
    }
    /** Takes back a whole step, or puts it back. */
    const travel = (way: 'undo' | 'redo') => () => { step.current = undefined; history.current?.stopCapturing(); history.current?.[way]() }
    /** A whole body, for a canvas that is still empty. */
    const fill = (lines: string) => {
      if (!text || text.toString().trim()) return
      step.current = undefined
      history.current?.stopCapturing()
      text.doc!.transact(() => text.insert(0, lines), ORIGIN)
    }
    /** An item as it is this moment, for code that runs right after a change. */
    const read = (id: string) => { const { nodes, edges } = parseCanvas(text?.toString() ?? ''); return [...nodes, ...edges].find(i => i.id === id) }
    return { edit, read, undo: travel('undo'), redo: travel('redo'), fill }
  }, [text])
  return { canvas, ...actions, canWrite: !!text, canUndo: !!history.current?.undoStack.length, canRedo: !!history.current?.redoStack.length }
}
