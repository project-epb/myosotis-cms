import type { Face } from '@/shared/model'
import { useEffect, useReducer } from 'react'
import { api } from './api'
import { wsApi } from './store'

export type ImageSize = { width: number, height: number, mime: string, face?: Face | null, poster?: boolean | null }
type Info = Record<string, { width: number | null, height: number | null, mime: string, face?: Face | null, poster?: boolean | null }>

// Stored image size, type and face, read once per file. Body images need the first two for their URLs and srcset (see
// RenderResolver.image), covers the face. Of a video, its size and whether it has a cover.
const sizes = new Map<string, ImageSize | null>()
const requested = new Set<string>()
const listeners = new Set<() => void>()

export const imageSize = (id: string) => sizes.get(id) ?? null
/** The workspace is known not to have the file. */
export const imageMissing = (id: string) => sizes.get(id) === null
export const onImageSizes = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }

/** `quiet`: known before anything shows them (an opened page brings them along). */
export function applyImageSizes(ids: string[], info: Info, quiet = false) {
  for (const id of ids) {
    const f = info[id]
    requested.add(id)
    sizes.set(id, f ? { width: f.width ?? 0, height: f.height ?? 0, mime: f.mime, face: f.face, poster: f.poster } : null)
  }
  if (!quiet) listeners.forEach(l => l())
}

const faceListeners = new Set<() => void>()
/** After the person set a face by hand here: what the server told about pictures before it is out of date. */
export const onFaceSet = (fn: () => void) => { faceListeners.add(fn); return () => { faceListeners.delete(fn) } }
export function faceSet(id: string, file: Info[string]) {
  applyImageSizes([id], { [id]: file })
  faceListeners.forEach(l => l())
}

export function requestImageSizes(wanted: string[]) {
  const ids = wanted.filter(id => !requested.has(id))
  if (!ids.length) return
  ids.forEach(id => requested.add(id))
  void api<Info>(wsApi('/files/info'), { body: { ids } }).then(info => applyImageSizes(ids, info)).catch(() => ids.forEach(id => requested.delete(id)))
}

/** What is known of a stored file; null until it is read. */
export function useImageSize(id: string | null): ImageSize | null {
  const [, update] = useReducer((n: number) => n + 1, 0)
  useEffect(() => onImageSizes(update), [])
  useEffect(() => { if (id) requestImageSizes([id]) }, [id])
  return id ? imageSize(id) : null
}

/** The face in a stored picture, once known. */
export const useFace = (id: string | null): Face | null => useImageSize(id)?.face ?? null
