import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpRight, Replace, Trash2, Type } from 'lucide-react'
import { titleOf, useTreeVersion } from '../../store'
import { Button, cx } from '../primitives'
import type { MentionClick } from './MarkdownEditor'

/**
 * The menu of a clicked mention chip, placed under the chip (above it when there is no room below) and following
 * it as the page scrolls. A transparent full-screen layer underneath takes the next tap outside, so dismissing it
 * on a phone never lands on the editor or anything else. Without write access only 「打开页面」 is offered.
 */
export function MentionMenu({ mention, canWrite, onClose, onOpen, onRepoint, onLabel, onDelete }: {
  mention: MentionClick | null
  canWrite: boolean
  onClose: () => void
  onOpen: (id: string) => void
  onRepoint: (m: MentionClick) => void
  onLabel: (m: MentionClick, label: string) => void
  onDelete: (m: MentionClick) => void
}) {
  useTreeVersion()
  const box = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState(false)
  const [label, setLabel] = useState('')
  const [pos, setPos] = useState<{ left: number, top: number } | null>(null)

  useEffect(() => { setEditing(false); setLabel(mention?.label ?? '') }, [mention])

  useLayoutEffect(() => {
    if (!mention) return
    const place = () => {
      const r = mention.rect(), el = box.current
      if (!r || !el) return
      const m = 8, gap = 4, w = el.offsetWidth, h = el.offsetHeight
      const left = Math.min(Math.max(r.left, m), innerWidth - w - m)
      const top = r.bottom + gap + h <= innerHeight - m || r.top - gap - h < m ? r.bottom + gap : r.top - gap - h
      setPos({ left, top })
    }
    place()
    addEventListener('scroll', place, true)
    addEventListener('resize', place)
    return () => { removeEventListener('scroll', place, true); removeEventListener('resize', place) }
  }, [mention, editing])

  useEffect(() => {
    if (!mention) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    document.addEventListener('keydown', key, true)
    return () => document.removeEventListener('keydown', key, true)
  }, [mention, onClose])

  if (!mention) return null
  const title = titleOf(mention.id)
  const shownTitle = title === null ? '页面不存在或无权查看' : title === undefined ? '…' : title || '未命名'

  return createPortal(
    <div data-layer className="fixed inset-0 z-[60]" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={box} role="menu" className="fixed w-60 max-w-[calc(100vw-1rem)] rounded-lg border border-line bg-surface shadow-xl shadow-black/10 p-1 motion-safe:animate-drop-in"
        style={pos ?? { left: 0, top: 0, visibility: 'hidden' }}>
        <div className="px-2.5 pt-1 pb-1.5 text-xs text-muted truncate" title={shownTitle}>{shownTitle}</div>
        {editing
          ? (
            <form className="px-1.5 pb-1.5 space-y-1.5" onSubmit={e => { e.preventDefault(); onLabel(mention, label) }}>
              <input autoFocus value={label} onChange={e => setLabel(e.target.value)} placeholder="留空则显示页面标题"
                className="w-full h-8 rounded-md border border-line bg-surface px-2.5 text-sm outline-none focus:border-accent" />
              <div className="flex justify-end gap-1.5">
                <Button size="sm" type="button" onClick={() => setEditing(false)}>取消</Button>
                <Button size="sm" variant="solid" type="submit">确定</Button>
              </div>
            </form>
          )
          : (
            <>
              <Item icon={<ArrowUpRight size={15} />} onClick={() => onOpen(mention.id)}>打开页面</Item>
              {canWrite && (
                <>
                  <Item icon={<Replace size={15} />} onClick={() => onRepoint(mention)}>换一个页面</Item>
                  <Item icon={<Type size={15} />} onClick={() => setEditing(true)}>改显示文字</Item>
                  <Item icon={<Trash2 size={15} />} danger onClick={() => onDelete(mention)}>删除</Item>
                </>
              )}
            </>
          )}
      </div>
    </div>,
    document.body,
  )
}

function Item({ icon, danger, onClick, children }: { icon: React.ReactNode, danger?: boolean, onClick: () => void, children: React.ReactNode }) {
  return (
    <button type="button" role="menuitem" onClick={onClick}
      className={cx('w-full flex items-center gap-2 h-9 sm:h-8 px-2.5 rounded-md text-sm text-left hover:bg-sunken', danger ? 'text-danger' : 'text-ink-soft hover:text-ink')}>
      <span className="shrink-0 opacity-80">{icon}</span>{children}
    </button>
  )
}
