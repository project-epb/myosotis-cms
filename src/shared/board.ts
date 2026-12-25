import type { CollectionSchema, Props, PropertyDef, SelectOption, ViewDef } from './model'

/** Members a board reads, all at once: paged, its columns would show wrong counts and later pages would scatter cards over them. */
export const BOARD_ROWS = 500

/** The property a board's columns come from; none when it is not chosen, deleted, or no longer a select. */
export const boardGroup = (view: ViewDef, schema: CollectionSchema): PropertyDef | undefined =>
  schema.properties.find(p => p.id === view.group && p.type === 'select')

export interface BoardColumn<R> { /** null: members without a value, or whose option was deleted. */ option: SelectOption | null, rows: R[] }

/** One column per option, in option order; members without one come first, in a column that is left out while empty. */
export function boardColumns<R extends { props: Props }>(rows: R[], group: PropertyDef): BoardColumn<R>[] {
  const columns = (group.options ?? []).map((option): BoardColumn<R> => ({ option, rows: [] }))
  const byId = new Map(columns.map(c => [c.option!.id as unknown, c]))
  const unset: BoardColumn<R> = { option: null, rows: [] }
  for (const r of rows) (byId.get(r.props[group.id]) ?? unset).rows.push(r)
  return unset.rows.length ? [unset, ...columns] : columns
}

/**
 * Where among all rows (`ids`, in manual order) a card dropped in a column goes: `column` holds that column's ids in
 * the same order, `before` the card it was dropped above, null for the end. Null when its present place already
 * reads right in the column: the order is shared by every view, so it changes only when it has to.
 */
export function dropPlace(ids: string[], column: string[], dragged: string, before: string | null): { target: string, side: 'before' | 'after' } | null {
  const rest = column.filter(id => id !== dragged)
  const at = before === null ? rest.length : rest.indexOf(before)
  const prev = rest[at - 1], next = rest[at], now = ids.indexOf(dragged)
  if ((!prev || ids.indexOf(prev) < now) && (!next || now < ids.indexOf(next))) return null
  return next ? { target: next, side: 'before' } : { target: prev, side: 'after' }
}
