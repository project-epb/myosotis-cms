import { lazy, Suspense, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import { fileIdOf } from '@/shared/file-ref'
import { fileUrl, isImageRef } from '@/shared/model'
import { Button, Popover, Spinner, cx } from '../primitives'
import { readSvg } from './icons'

const EmojiTab = lazy(() => import('./EmojiTab'))
const LineIconTab = lazy(() => import('./LineIconTab'))

const TABS = { emoji: 'Emoji', icon: '图标', image: '图片' }
type Tab = keyof typeof TABS

interface Choosing {
  value: string | null
  busy: boolean
  error: string
  onPick: (value: string | null) => Promise<void>
  onFile: (file: File) => Promise<void>
  /** The ways to choose a picture. */
  children: ReactNode
}

/** The window of MediaPopover: ways to choose a picture, for an icon in one of three tabs. */
export function MediaPanel({ kind, open, onClose, align, ...choosing }: Choosing & { kind: 'icon' | 'cover', open: boolean, onClose: () => void, align: 'left' | 'right' }) {
  return (
    <Popover open={open} onClose={onClose} align={align} className={kind === 'icon' ? 'w-[22rem] flex flex-col' : 'w-72 p-2 space-y-2'}>
      {kind === 'icon' ? <IconTabs {...choosing} /> : choosing.children}
    </Popover>
  )
}

function IconTabs({ value, busy, error, onPick, onFile, children }: Choosing) {
  const file = value && value.endsWith('.svg') ? fileIdOf(value) : null
  // Null until the file tells whether it is one of our icons.
  const [tab, setTab] = useState<Tab | null>(file ? null : value && isImageRef(value) ? 'image' : 'emoji')
  const [icon, setIcon] = useState<ReturnType<typeof readSvg>>(null)
  useEffect(() => {
    if (!file) return
    void fetch(fileUrl(file)).then(r => r.text()).then(readSvg, () => null).then(found => {
      setIcon(found)
      setTab(t => t ?? (found ? 'icon' : 'image'))
    })
  }, [file])
  const list = useRef<HTMLDivElement>(null)
  const keys = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (by) ([...list.current!.children].at(([...list.current!.children].indexOf(e.target as Element) + by) % 3) as HTMLElement).focus()
  }
  const loading = <div className="flex-1 flex items-center justify-center"><Spinner /></div>
  return (
    // Shrinks with the popover where there is less room, and what is in it scrolls.
    <div className={cx('min-h-0 flex flex-col', tab !== 'image' && 'h-[26.5rem]')}>
      <div ref={list} role="tablist" aria-label="图标的种类" onKeyDown={keys} className="shrink-0 flex gap-1 px-1 pb-1 border-b border-line">
        {(Object.keys(TABS) as Tab[]).map(t => (
          <button key={t} role="tab" id={`icon-tab-${t}`} aria-selected={t === tab} aria-controls="icon-tab-panel" tabIndex={t === (tab ?? 'emoji') ? 0 : -1} onClick={() => setTab(t)}
            className={cx('h-8 px-3 rounded-md text-sm', t === tab ? 'bg-sunken text-ink' : 'text-muted hover:text-ink')}>{TABS[t]}</button>
        ))}
      </div>
      <div role="tabpanel" id="icon-tab-panel" aria-labelledby={`icon-tab-${tab}`} className="flex-1 min-h-0 flex flex-col p-1 pt-2 gap-2">
        <Suspense fallback={loading}>
          {tab === null ? loading
            : tab === 'emoji' ? <EmojiTab value={value} onPick={v => void onPick(v)} />
            : tab === 'icon' ? <LineIconTab current={icon} disabled={busy} onFile={f => void onFile(f)} />
            : children}
        </Suspense>
      </div>
      {(value !== null || busy || (error && tab !== 'image')) && (
        <div className="shrink-0 flex items-center gap-2 px-1 pt-1 border-t border-line">
          {value !== null && <Button size="sm" variant="danger" onClick={() => void onPick(null)}><Trash2 size={13} /> 移除</Button>}
          {busy && <Spinner />}
          {error && tab !== 'image' && <div role="alert" className="text-xs text-danger">{error}</div>}
        </div>
      )}
    </div>
  )
}
