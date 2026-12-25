import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Plus } from 'lucide-react'
import type { ViewRow } from '../../api'
import { boardColumns, boardGroup, dropPlace } from '@/shared/board'
import { SYS, listOf, type CollectionSchema, type PropertyDef, type PropValue, type ViewDef } from '@/shared/model'
import { PropValueView } from '../props/PropEditor'
import { PropIcon } from '../props/PropertyMenu'
import { PageIcon } from '../doc/PageMedia'
import { Button, OptionChip, cx, useMediaQuery } from '../primitives'
import { draggedId, endDrag, registerTouchDrop, startDrag, touchDragProps } from '../dnd'
import { usePageLink } from '../peek'

const DRAG_KIND = 'card'
/** Key of the column without an option, and the touch zone below a column's last card. */
const UNSET = 'unset', END = 'end'

export interface CardMove {
  /** The value of the column dropped in (null clears it); absent when the card stays in its column. */
  value?: string | null
  /** The new place in the manual order; null leaves the order alone. */
  place: ReturnType<typeof dropPlace>
}

export function BoardView({ rows, schema, view, className, onMove, manual, onAdd, onPickGroup }: {
  rows: ViewRow[], schema: CollectionSchema, view: ViewDef
  className?: string
  /** Absent: cards cannot be dragged. */
  onMove?: (id: string, to: CardMove) => void
  /** Dropping also changes the manual order: the view has no sorts and the reader may reorder. */
  manual?: boolean
  onAdd?: (value: string | null) => void
  /** Choosing the property to group by; absent for readers who may not change the view. */
  onPickGroup?: (id: string) => void
}) {
  const group = boardGroup(view, schema)
  if (!group) return <PickGroup view={view} schema={schema} onPick={onPickGroup} />
  return <Columns {...{ rows, schema, view, className, onMove, manual, onAdd, group }} />
}

function PickGroup({ view, schema, onPick }: { view: ViewDef, schema: CollectionSchema, onPick?: (id: string) => void }) {
  const selects = schema.properties.filter(p => p.type === 'select')
  return (
    <div className="mt-3 rounded-lg border border-dashed border-line-strong px-4 py-6 text-sm text-ink-soft">
      <p>{view.group ? '原来用来分列的属性已经删除，或不再是单选。' : '还没有选择按哪个属性分列。'}{onPick && (selects.length ? '请选一个：' : '看板需要一个单选属性，请先在「属性」里添加。')}</p>
      {onPick && selects.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {selects.map(p => <Button key={p.id} size="sm" variant="outline" onClick={() => onPick(p.id)}><PropIcon type="select" />{p.name}</Button>)}
        </div>
      )}
    </div>
  )
}

const isEmpty = (v: PropValue | undefined) => v === undefined || v === null || v === '' || v === false || (Array.isArray(v) && !v.length)
/** Whether a card has something to show for a property; an option deleted since shows nothing. */
const filled = (d: PropertyDef, v: PropValue | undefined) =>
  !isEmpty(v) && (d.type !== 'select' && d.type !== 'multi_select' || listOf(v).some(id => d.options?.some(o => o.id === id)))

const DropLine = ({ className }: { className: string }) => <i className={cx('absolute inset-x-0 h-0.5 rounded-full bg-accent', className)} />

function Columns({ rows, schema, view, className, onMove, manual, onAdd, group }: Omit<Parameters<typeof BoardView>[0], 'onPickGroup'> & { group: PropertyDef }) {
  const pageLink = usePageLink()
  const coarse = useMediaQuery('(pointer: coarse)')
  const columns = boardColumns(rows, group).map(c => ({ ...c, key: c.option?.id ?? UNSET }))
  const defs = view.columns.map(id => schema.properties.find(p => p.id === id)).filter((d): d is PropertyDef => !!d)
  const [over, setOver] = useState<{ column: string, before: string | null } | null>(null)
  const [held, setHeld] = useState<string | null>(null)

  /** The card a drop at `y` lands above, null for the end; undefined where dropping `dragged` changes nothing. */
  const beforeAt = (el: HTMLElement, y: number, dragged: string): string | null | undefined => {
    const own = columns.find(c => c.key === el.dataset.dropId)?.rows.some(r => r.id === dragged)
    if (!manual) return own ? undefined : null
    const cards = [...el.querySelectorAll<HTMLElement>('[data-card]')].filter(c => c.dataset.card !== dragged)
    return cards.find(c => { const r = c.getBoundingClientRect(); return y < r.top + r.height / 2 })?.dataset.card ?? null
  }
  const drop = (dragged: string, key: string, before: string | null) => {
    const to = columns.find(c => c.key === key)
    if (!onMove || !to) return
    const place = manual ? dropPlace(rows.map(r => r.id), to.rows.map(r => r.id), dragged, before) : null
    const own = to.rows.some(r => r.id === dragged)
    if (!own || place) onMove(dragged, { ...(own ? {} : { value: to.option?.id ?? null }), place })
  }
  // The touch handler is registered once per kind and must see the columns as they are when the finger moves.
  const latest = useRef({ beforeAt, drop })
  latest.current = { beforeAt, drop }
  const movable = !!onMove
  useEffect(() => {
    if (!movable || !coarse) return
    return registerTouchDrop(DRAG_KIND, {
      edgeScroll: true,
      zone: (el, _x, y, dragged) => { const before = latest.current.beforeAt(el, y, dragged); return before === undefined ? null : before ?? END },
      over: (column, zone) => setOver(column && zone ? { column, before: zone === END ? null : zone } : null),
      drop: (dragged, column, zone) => latest.current.drop(dragged, column, zone === END ? null : zone),
    })
  }, [movable, coarse])

  return (
    <div className={cx('flex gap-3 overflow-x-auto scroll-thin pt-3 pb-3', className)}>
      {columns.map(c => {
        const here = over?.column === c.key ? over : null
        const last = c.rows.findLast(r => r.id !== held)?.id
        return (
          // As tall as the tallest column, so the empty space below a short one takes drops too.
          <div key={c.key} className="w-66 shrink-0" data-drop-kind={DRAG_KIND} data-drop-id={c.key}
            onDragOver={onMove && (e => {
              const dragged = draggedId(DRAG_KIND)
              const before = dragged ? beforeAt(e.currentTarget, e.clientY, dragged) : undefined
              if (before === undefined) return
              e.preventDefault()
              if (here?.before !== before) setOver({ column: c.key, before })
            })}
            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(o => o?.column === c.key ? null : o) }}
            onDrop={onMove && (e => {
              e.preventDefault()
              const dragged = draggedId(DRAG_KIND)
              // The card moves to another column's list, which removes the element its own dragend would come from.
              endDrag()
              setHeld(null)
              setOver(null)
              if (dragged && here) drop(dragged, c.key, here.before)
            })}>
            <section aria-label={c.option?.name ?? '未设置'}
              className={cx('flex flex-col max-h-[75dvh] rounded-lg bg-sunken', here && 'ring-1 ring-inset ring-accent/50')}>
              <header className="flex items-center gap-2 px-2.5 h-10 shrink-0 text-[13px]">
                {c.option ? <span className="min-w-0 truncate"><OptionChip name={c.option.name} color={c.option.color} /></span> : <span className="text-ink-soft">未设置</span>}
                <span className="text-muted tabular-nums">{c.rows.length}</span>
              </header>
              <div className={cx('flex flex-col gap-2 min-h-0 overflow-y-auto scroll-thin px-2 pt-1.5', onAdd ? 'pb-1.5' : 'pb-2.5')}>
                {c.rows.map(r => (
                  <div key={r.id} data-card={r.id} className="relative shrink-0">
                    {manual && here?.before === r.id && <DropLine className="-top-[5px]" />}
                    {manual && here?.before === null && r.id === last && <DropLine className="-bottom-[5px]" />}
                    <Link {...pageLink(r.id)}
                      draggable={movable && !coarse}
                      {...(movable && coarse ? touchDragProps(DRAG_KIND, r.id) : {})}
                      onDragStart={e => {
                        startDrag(e, DRAG_KIND, r.id)
                        // The browser takes the drag image after this event: dim the card only once it has.
                        const dim = requestAnimationFrame(() => setHeld(r.id))
                        // On the element, not through React: a live update may take it to another column's list meanwhile.
                        e.currentTarget.addEventListener('dragend', () => { cancelAnimationFrame(dim); endDrag(); setHeld(null); setOver(null) }, { once: true })
                      }}
                      className={cx('block rounded-md border border-line bg-surface px-3 py-2 hover:border-line-strong hover:shadow-sm transition', movable && coarse && 'select-none', held === r.id && 'opacity-40')}>
                      <div className="flex gap-1.5 text-[14px] leading-5 font-medium">
                        {typeof r.props[SYS.icon] === 'string' && <span className="flex h-5 shrink-0 items-center"><PageIcon icon={r.props[SYS.icon] as string} size={15} /></span>}
                        <span className="min-w-0 break-words">{r.title || <span className="text-muted">未命名</span>}</span>
                      </div>
                      {defs.filter(d => filled(d, r.props[d.id])).map(d => (
                        <div key={d.id} title={d.name} className="mt-1 flex items-center overflow-hidden whitespace-nowrap text-[12.5px] leading-5 text-ink-soft"><PropValueView def={d} value={r.props[d.id]} compact />{d.type === 'checkbox' && <span className="ml-1.5">{d.name}</span>}</div>
                      ))}
                    </Link>
                  </div>
                ))}
              </div>
              {onAdd && (
                <button onClick={() => onAdd(c.option?.id ?? null)} className="m-1.5 mt-0 flex items-center gap-1.5 h-8 shrink-0 rounded-md px-2 text-[13px] text-muted hover:bg-line/60 hover:text-ink">
                  <Plus size={14} /> 新建
                </button>
              )}
            </section>
          </div>
        )
      })}
      {!columns.length && <p className="py-3 text-sm text-muted">「{group.name}」还没有选项，添加选项后这里会按选项分列。</p>}
    </div>
  )
}
