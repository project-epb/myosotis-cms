import type React from 'react'

// Native HTML5 drag and drop. dataTransfer contents are unreadable during dragover, so the dragged
// item lives here; `kind` keeps sidebar drags from landing in a table and vice versa.
let dragging: { kind: string, id: string } | null = null

export function draggedId(kind: string): string | null {
  return dragging?.kind === kind ? dragging.id : null
}

export function startDrag(e: React.DragEvent, kind: string, id: string, image?: Element | null) {
  dragging = { kind, id }
  e.dataTransfer.effectAllowed = 'move'
  e.dataTransfer.setData('text/plain', id)
  if (image) e.dataTransfer.setDragImage(image, 12, 12)
}

export function endDrag() { dragging = null }

/** Neighbours of the drop position in `ids`, ignoring the dragged item itself. */
export function neighbours(ids: string[], dragged: string, target: string, side: 'before' | 'after') {
  const list = ids.filter(i => i !== dragged)
  const at = list.indexOf(target) + (side === 'after' ? 1 : 0)
  return { prevId: list[at - 1] ?? null, nextId: list[at] ?? null }
}

/** Move `dragged` next to `target` in a local list, matching what the server will do. */
export function reorder<T extends { id: string }>(items: T[], dragged: string, target: string, side: 'before' | 'after'): T[] {
  const item = items.find(i => i.id === dragged)
  if (!item) return items
  const rest = items.filter(i => i.id !== dragged)
  const at = rest.findIndex(i => i.id === target) + (side === 'after' ? 1 : 0)
  return [...rest.slice(0, at), item, ...rest.slice(at)]
}
