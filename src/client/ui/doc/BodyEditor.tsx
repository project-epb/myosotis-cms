import { useEffect, useRef, useState } from 'react'
import { AtSign, ImagePlus, LayoutGrid } from 'lucide-react'
import { uploadFile } from '../../api'
import { useTree } from '../../store'
import { Markdown } from '../Markdown'
import { PagePicker } from '../PagePicker'
import { ViewPicker } from '../collection/ViewPicker'
import { Button, cx, useMediaQuery } from '../primitives'

export type BodyMode = 'write' | 'read' | 'split'

/**
 * Plain textarea editor (MVP). `[[` opens the page picker and inserts a mention; pasted or dropped
 * images upload and insert `![](file:<id>)`.
 */
export function BodyEditor({ value, onChange, onSave, emptyHint }: { value: string, onChange: (v: string) => void, onSave: () => void, emptyHint?: string }) {
  // Pages with content open for reading, empty ones for writing.
  const [mode, setMode] = useState<BodyMode>(() => value.trim() ? 'read' : 'write')
  const [picker, setPicker] = useState<null | 'mention' | 'mention-bracket'>(null)
  const [viewPicker, setViewPicker] = useState(false)
  const [uploading, setUploading] = useState(0)
  const ta = useRef<HTMLTextAreaElement>(null)
  // Side-by-side needs width; on narrow screens split falls back to plain writing.
  const narrow = useMediaQuery('(max-width: 1023px)')
  const fileInput = useRef<HTMLInputElement>(null)
  useTree()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); onSave() }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') { e.preventDefault(); setMode(m => m === 'read' ? 'write' : 'read') }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onSave])

  const autosize = () => {
    const el = ta.current
    if (!el) return
    el.style.height = '0'
    el.style.height = Math.max(el.scrollHeight, 320) + 'px'
  }
  useEffect(autosize, [value, mode])

  const insert = (text: string, replaceBefore = 0) => {
    const el = ta.current
    const start = el ? el.selectionStart - replaceBefore : value.length
    const end = el ? el.selectionEnd : value.length
    const next = value.slice(0, start) + text + value.slice(end)
    onChange(next)
    requestAnimationFrame(() => {
      if (!el) return
      el.focus()
      el.selectionStart = el.selectionEnd = start + text.length
    })
  }

  const uploadAndInsert = async (files: File[]) => {
    for (const f of files) {
      setUploading(n => n + 1)
      try {
        const row = await uploadFile(f)
        insert(`${f.type.startsWith('image/') ? '!' : ''}[${f.name.replace(/[[\]]/g, '')}](file:${row.id})\n`)
      } finally {
        setUploading(n => n - 1)
      }
    }
  }

  const textarea = (
    <textarea
      ref={ta}
      value={value}
      placeholder={emptyHint ?? '开始写作…  [[ 插入页面链接，可直接粘贴图片'}
      onChange={e => {
        const v = e.target.value
        onChange(v)
        const pos = e.target.selectionStart
        if (v.slice(pos - 2, pos) === '[[') setPicker('mention-bracket')
      }}
      onPaste={e => {
        const files = [...e.clipboardData.files]
        if (files.length) { e.preventDefault(); void uploadAndInsert(files) }
      }}
      onDrop={e => {
        const files = [...e.dataTransfer.files]
        if (files.length) { e.preventDefault(); void uploadAndInsert(files) }
      }}
      onKeyDown={e => {
        if (e.key === 'Tab') { e.preventDefault(); insert('  ') }
      }}
      spellCheck={false}
      className="editor-textarea w-full resize-none overflow-hidden placeholder:text-muted/50"
    />
  )

  return (
    <div>
      <div className={cx('flex flex-wrap items-center gap-1 mb-3 -ml-2 text-muted', mode !== 'read' && 'sticky top-12 z-10 py-1 bg-paper/90 backdrop-blur')}>
        <div className="inline-flex rounded-md bg-sunken p-0.5 mr-2">
          {(narrow ? ['read', 'write'] as BodyMode[] : ['read', 'write', 'split'] as BodyMode[]).map(m => (
            <button key={m} onClick={() => setMode(m)} className={cx('h-6 px-2.5 rounded text-xs', mode === m ? 'bg-surface text-ink shadow-sm' : 'hover:text-ink')}>
              {{ read: '阅读', write: '写作', split: '对照' }[m]}
            </button>
          ))}
        </div>
        {mode !== 'read' && <>
          <Button size="sm" onClick={() => setPicker('mention')} title="插入页面链接（也可以输入 [[）"><AtSign size={14} /><span className="max-sm:hidden">链接</span></Button>
          <Button size="sm" onClick={() => fileInput.current?.click()}><ImagePlus size={14} /><span className="max-sm:hidden">图片</span></Button>
          <Button size="sm" onClick={() => setViewPicker(true)}><LayoutGrid size={14} /><span className="max-sm:hidden">嵌入视图</span></Button>
          {uploading > 0 && <span className="text-xs">上传中…</span>}
        </>}
        <input ref={fileInput} type="file" multiple hidden onChange={e => { void uploadAndInsert([...(e.target.files ?? [])]); e.target.value = '' }} />
      </div>

      {mode === 'read' && (value.trim()
        ? <div onDoubleClick={() => setMode('write')}><Markdown md={value} /></div>
        : <button onClick={() => setMode('write')} className="text-muted/70 font-serif text-[1.0625rem]">空白页面，点击开始写作</button>)}
      {(mode === 'write' || (mode === 'split' && narrow)) && textarea}
      {mode === 'split' && !narrow && (
        <div className="grid grid-cols-2 gap-8">
          <div className="border-r border-line pr-8">{textarea}</div>
          <div><Markdown md={value} /></div>
        </div>
      )}

      <PagePicker
        open={picker !== null}
        onClose={() => setPicker(null)}
        onPick={id => { insert(`:page{#${id}}`, picker === 'mention-bracket' ? 2 : 0); setPicker(null) }}
        placeholder="链接到哪个页面？"
      />
      <ViewPicker open={viewPicker} onClose={() => setViewPicker(false)} onPick={viewId => { setViewPicker(false); insert(`\n::view{#${viewId}}\n`) }} />
    </div>
  )
}
