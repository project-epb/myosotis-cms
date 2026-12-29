import { matchesFilters } from '@/shared/row-filter'
import { knownOptions, rowOrder } from '@/shared/row-order'
import type { CollectionSchema, ViewFilter, ViewSort } from '@/shared/model'
import type { ViewRow } from './api'
import type { LiveMessage } from './live'

// Keeps the rows of an open collection page in step with live messages without reading them again (spec:
// 2026-12-03-lazy-tree-and-paging, 13). D1 bills by rows read, and a reread reads the whole collection.
// What a message does not settle is a doubt, and the page rereads once the changes pause.

/** The first rows of a view, in order, and how many there are with (`total`) and without (`all`) its filters. */
export interface RowList { rows: ViewRow[], total: number, all: number }

/** Who is looking: `role` in the collection's workspace. */
export interface Viewer { id: string | undefined, role: string | undefined }

/** What a live message means for a collection's members. `seen`: whether the viewer may see it; null when unsure. */
export type MemberChange =
  | { kind: 'saved', row: ViewRow, seen: boolean | null }
  /** Not a member before: created, moved in or restored. */
  | { kind: 'joined', row: ViewRow, seen: boolean | null }
  | { kind: 'left', id: string, seen: boolean | null }
  | { kind: 'placed', id: string, sortKey: string }
  /** Something about the members changed that the message does not tell. */
  | { kind: 'unknown' }

const FULL = 3
/** What a page's settings alone give the viewer. */
const common = (seen: { memberAccess: number, isPublic: boolean }, viewer: Viewer) =>
  Math.max(seen.isPublic ? 1 : 0, viewer.role === 'owner' || viewer.role === 'member' ? seen.memberAccess : 0)

/** The viewer's level on a page, as levelOf in server/core/access.ts gives a person; null when the message does not settle it. */
export function levelIn(seen: LiveMessage['seen'], viewer: Viewer): number | null {
  if (!seen) return null
  const level = common(seen, viewer)
  if (level >= FULL) return level
  if (!seen.users || !viewer.id) return null
  const at = viewer.role ? seen.users.indexOf(viewer.id) : -1
  return at < 0 ? level : seen.levels ? Math.max(level, seen.levels[at]) : null
}

function sees(seen: LiveMessage['seen'], viewer: Viewer): boolean | null {
  const level = levelIn(seen, viewer)
  if (level !== null) return level > 0
  return seen && (common(seen, viewer) > 0 || (!!viewer.id && !!seen.users?.includes(viewer.id))) ? true : null
}

/** Null when the message has nothing to do with the collection's members. Not for changes to the collection itself. */
export function memberChange(m: LiveMessage, collectionId: string, viewer: Viewer): MemberChange | null {
  if (m.type === 'page') {
    if (m.parentId !== collectionId) return null
    if (!m.row) return { kind: 'unknown' }
    return { kind: m.created ? 'joined' : 'saved', row: m.row, seen: sees(m.seen, viewer) }
  }
  if (m.type !== 'tree' || m.pageId === collectionId) return null
  if (!m.move || !m.pageId) return { kind: 'unknown' }
  const { from, to } = m.move
  if (from === collectionId && to === collectionId) return m.sortKey === undefined ? { kind: 'unknown' } : { kind: 'placed', id: m.pageId, sortKey: m.sortKey }
  if (from === collectionId) return { kind: 'left', id: m.pageId, seen: sees(m.seen, viewer) }
  if (to === collectionId) return m.row ? { kind: 'joined', row: m.row, seen: sees(m.seen, viewer) } : { kind: 'unknown' }
  return null
}

export interface RowRules {
  filters: ViewFilter[], sorts: ViewSort[], schema: CollectionSchema
  /** Rows shown at most (a board); the rest only count. */
  max?: number
  /**
   * Rows a read would not give where they are: edited in place until they sort elsewhere or no longer pass the filters,
   * or being dragged. They say nothing about where others go. Updated along.
   */
  loose: Set<string>
  /** Rows that came with a later page, which does not count: the total may lack one whose message is still to come. Updated along. */
  appended: Set<string>
  /** The counts were read so recently that they may or may not have this change in them already. */
  fresh?: boolean
}

/** `rows`: the rows shown may be wrong. `total`: they are right, the counts may be off by a few. */
export type Doubt = 'rows' | 'total' | null

export function applyChange(list: RowList, change: MemberChange, rules: RowRules): { list: RowList, doubt: Doubt } {
  const { filters, sorts, schema, loose, appended } = rules
  const { rows, total, all } = list
  const same = (doubt: Doubt) => ({ list, doubt })
  if (change.kind === 'unknown') return same('rows')
  const id = change.kind === 'saved' || change.kind === 'joined' ? change.row.id : change.id
  const order = rowOrder(schema, sorts)
  const held = rows.find(r => r.id === id)
  /** Every member there is to show is loaded, so there is nothing after the last row. */
  const complete = rows.length >= total
  const counted = (by: number) => ({ total: total + by, all: all + by })
  /** Where a row goes among `among`, or null past the last one loaded. */
  const placeIn = (among: ViewRow[], row: ViewRow) => {
    const at = among.findIndex(r => !loose.has(r.id) && order(r, row) > 0)
    return at >= 0 ? at : complete ? among.length : null
  }
  const insert = (among: ViewRow[], at: number, row: ViewRow) => [...among.slice(0, at), row, ...among.slice(at)].slice(0, rules.max)

  // Who may see it changed, and the viewer does not. Among the rows not shown, it may have been counted until now.
  const hidden = change.kind === 'saved' && change.seen === false
  if (hidden && !held) return same(complete && !filters.length ? null : 'total')
  if (change.kind === 'left' || hidden) {
    if (held) {
      loose.delete(id)
      appended.delete(id)
      // A board has no next page to fill up from.
      return { list: { rows: rows.filter(r => r !== held), ...counted(-1) }, doubt: rules.max && !complete ? 'rows' : null }
    }
    if (change.seen === false || (complete && !filters.length)) return same(null)
    if (change.seen === null || (filters.length && !complete)) return same('total')
    return { list: { rows, total: complete ? total : total - 1, all: all - 1 }, doubt: rules.fresh ? 'total' : null }
  }

  if (change.kind === 'placed') {
    if (!held) {
      const last = rows.findLast(r => !loose.has(r.id))
      const after = !sorts.length && !!last?.sortKey && order(last, { ...last, sortKey: change.sortKey }) < 0
      return same(complete || after ? null : 'rows')
    }
    const row = { ...held, sortKey: change.sortKey }
    // Edited in place, it stays where it is.
    if (sorts.length && loose.has(id)) return { list: { ...list, rows: rows.map(r => r === held ? row : r) }, doubt: null }
    loose.delete(id)
    const rest = rows.filter(r => r !== held), at = placeIn(rest, row)
    return { list: { ...list, rows: at === null ? rest : insert(rest, at, row) }, doubt: rules.max && at === null ? 'rows' : null }
  }

  const { row, seen } = change
  const passes = (r: ViewRow) => matchesFilters(r, filters, schema)
  if (held && change.kind === 'saved') {
    // The place in the manual order comes from moves alone: a save may have read it before one.
    const next = { ...row, sortKey: held.sortKey ?? row.sortKey }
    // It does not jump away, or vanish, under the hands of whoever edits it.
    if (order(held, next) || !passes(next)) loose.add(id)
    return { list: { ...list, rows: rows.map(r => r === held ? next : r) }, doubt: null }
  }
  if (held) {
    // A read found it between its creation and its first values, and sorted it as empty.
    const uncounted = appended.delete(id)
    const rest = rows.filter(r => r !== held)
    if (!passes(row)) return { list: { rows: rest, total: total - 1, all }, doubt: uncounted ? 'total' : null }
    const at = order(held, row) ? placeIn(rest, row) : rows.indexOf(held)
    return { list: { rows: at === null ? rest : insert(rest, at, row), ...counted(uncounted && !rules.fresh ? 1 : 0) }, doubt: uncounted && rules.fresh ? 'total' : null }
  }
  if (seen === false) return same(null)
  // Of the filters, only `contains` reads an option's name.
  const named = [...sorts.map(s => s.property), ...filters.filter(f => f.op === 'contains').map(f => f.property)]
  if (row.sortKey === undefined || !knownOptions(schema, named, row) || rows.some(r => r.sortKey === undefined)) return same('rows')
  const at = passes(row) ? placeIn(rows, row) : null
  if (change.kind === 'joined') {
    if (seen === null) return same(at === null ? 'total' : 'rows')
    return {
      list: { rows: at === null ? rows : insert(rows, at, row), total: passes(row) ? total + 1 : total, all: all + 1 },
      doubt: rules.fresh && (!complete || filters.length) ? 'total' : null,
    }
  }
  // It was a member all along. With filters it matters whether it passed before the edit, which only a complete list
  // tells: there it would be.
  if (filters.length) {
    if (!complete) return same('rows')
    if (at === null) return same(null)
    return seen ? { list: { rows: insert(rows, at, row), total: total + 1, all }, doubt: null } : same('rows')
  }
  if (at === null) return same(null)
  // It was beyond the loaded rows, and its new values sort it among them. Without sorts, or with all rows loaded, it
  // should have been here.
  if (complete || !sorts.length || !seen) return same('rows')
  return { list: { ...list, rows: insert(rows, at, row) }, doubt: null }
}

/**
 * Adds the next page to the rows. It was asked for from `anchor`, the last row in place then, on: null when the answer
 * lacks it, because rows before it went away and the page starts too late.
 */
export function appendRows(rows: ViewRow[], page: ViewRow[], anchor: string | undefined): ViewRow[] | null {
  const at = anchor === undefined ? -1 : page.findIndex(r => r.id === anchor)
  if (anchor !== undefined && at < 0) return null
  const have = new Set(rows.map(r => r.id))
  return [...rows, ...page.slice(at + 1).filter(r => !have.has(r.id))]
}

const QUIET_MS = 5_000, LONGEST_MS = 60_000, SOON_MS = 300
/** Rereads once doubts pause: `quiet` after the last change, and `longest` after the first doubt about rows even if they do not. */
export function rereadLater(reread: () => void, quiet = QUIET_MS, longest = LONGEST_MS) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let latest = Infinity
  const clear = () => { if (timer) clearTimeout(timer); timer = null; latest = Infinity }
  const wait = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => { clear(); reread() }, Math.max(0, Math.min(quiet, latest - Date.now())))
  }
  return {
    /** After every change to the members. */
    changed(doubt: Doubt) {
      if (doubt === 'rows') latest = Math.min(latest, Date.now() + longest)
      if (doubt || timer) wait()
    },
    /** Doubts so far are settled, or no longer matter. */
    clear,
    waiting: () => timer !== null,
  }
}

/** Rereads for the first doubt in a while at once, or nearly; for those that follow once they pause. */
export function rereadSoon(reread: () => void) {
  let soon: ReturnType<typeof setTimeout> | null = null, last = 0
  const run = () => { soon = null; last = Date.now(); reread() }
  const later = rereadLater(run)
  return {
    doubt() {
      if (soon) return
      if (later.waiting() || Date.now() - last < QUIET_MS) later.changed('rows')
      else soon = setTimeout(run, SOON_MS)
    },
    clear: later.clear,
  }
}
