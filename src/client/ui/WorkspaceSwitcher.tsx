import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Check, ChevronsUpDown, Plus } from 'lucide-react'
import { api } from '../api'
import { loadWorkspaces, switchWorkspace, useCurrentWorkspace, useWorkspaces } from '../store'
import { iconUrl, useInstance } from '../instance'
import { PageIcon } from './doc/PageMedia'
import { Popover, cx } from './primitives'

/** Sidebar header: the current workspace, and a menu to switch to another or create one. */
export function WorkspaceSwitcher() {
  const instance = useInstance()
  const current = useCurrentWorkspace()
  const list = useWorkspaces()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const pick = async (id: string) => {
    setOpen(false)
    await switchWorkspace(id)
    navigate('/')
  }
  const create = async () => {
    const { id } = await api<{ id: string }>('/api/workspaces', { body: { name } })
    await loadWorkspaces()
    setCreating(false); setName('')
    await pick(id)
  }
  const icon = current?.icon
  return (
    <div className="relative min-w-0 mr-auto">
      <button onClick={() => setOpen(o => !o)} title="切换工作区"
        className="inline-flex items-center gap-1.5 min-w-0 max-w-full h-8 pl-1 pr-1.5 rounded hover:bg-sunken font-serif text-[15px] font-semibold tracking-wide text-ink">
        {icon ? <PageIcon icon={icon} size={20} /> : <img src={iconUrl(instance.icon)} alt="" className="size-5 rounded object-contain shrink-0" />}
        <span className="truncate">{current?.name ?? instance.name}</span>
        <ChevronsUpDown size={13} className="shrink-0 text-muted" />
      </button>
      <Popover open={open} onClose={() => { setOpen(false); setCreating(false) }} className="w-64">
        <div className="px-2.5 pt-1 pb-1.5 text-[11px] text-muted">{instance.name}</div>
        {list.map(w => (
          <button key={w.id} onClick={() => void pick(w.id)} className={cx('w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-sm text-left hover:bg-sunken', w.id === current?.id && 'bg-accent-soft')}>
            {w.icon ? <PageIcon icon={w.icon} size={16} emojiStyle={w.emojiStyle} /> : <span className="size-4 rounded bg-sunken text-[10px] inline-flex items-center justify-center text-muted shrink-0">{[...w.name][0]}</span>}
            <span className="truncate">{w.name}</span>
            {w.id === current?.id && <Check size={13} className="ml-auto text-accent shrink-0" />}
          </button>
        ))}
        <div className="border-t border-line mt-1 pt-1">
          {creating
            ? (
              <form onSubmit={e => { e.preventDefault(); void create() }} className="flex items-center gap-1 px-1">
                <input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="工作区名称"
                  className="flex-1 min-w-0 h-7 rounded border border-line bg-surface px-2 text-sm outline-none focus:border-accent" />
                <button type="submit" className="h-7 px-2 rounded text-sm text-accent hover:bg-accent-soft">创建</button>
              </form>
            )
            : (
              <button onClick={() => setCreating(true)} className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-sm text-muted hover:bg-sunken hover:text-ink">
                <Plus size={14} /> 新建工作区
              </button>
            )}
        </div>
      </Popover>
    </div>
  )
}
