import { useEffect, useRef, useState } from 'react'
import { CircleHelp } from 'lucide-react'
import { uploadFile } from '../../api'
import { Markdown } from '../Markdown'
import { PagePicker } from '../PagePicker'
import { ViewPicker } from '../collection/ViewPicker'
import { Button, cx, useMediaQuery } from '../primitives'
import { MarkdownEditor, type MarkdownEditorHandle } from './MarkdownEditor'
import { EditorToolbar } from './EditorToolbar'
import { SyntaxHelp } from './SyntaxHelp'

export type BodyMode = 'write' | 'read' | 'split'

/**
 * Body with read / write / split modes. Writing uses the CodeMirror editor: `[[` completes page
 * mentions, pasted or dropped files upload and insert `![](file:<id>)`.
 */
export function BodyEditor({ value, onChange, onSave, emptyHint }: { value: string, onChange: (v: string) => void, onSave: () => void, emptyHint?: string }) {
  // Pages with content open for reading, empty ones for writing.
  const [mode, setMode] = useState<BodyMode>(() => value.trim() ? 'read' : 'write')
  const [picker, setPicker] = useState(false)
  const [help, setHelp] = useState(false)
  const [viewPicker, setViewPicker] = useState(false)
  const [uploading, setUploading] = useState(0)
  const editor = useRef<MarkdownEditorHandle>(null)
  // Side-by-side needs width; on narrow screens split falls back to plain writing.
  const narrow = useMediaQuery('(max-width: 1023px)')
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); onSave() }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') { e.preventDefault(); setMode(m => m === 'read' ? 'write' : 'read') }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onSave])

  const insert = (text: string) => editor.current?.insert(text)

  const uploadAndInsert = async (files: File[]) => {
    for (const f of files) {
      setUploading(n => n + 1)
      try {
        const row = await uploadFile(f)
        // Media by MIME type: iOS screen recordings arrive as video/quicktime and must still become a player.
        const name = f.name.replace(/[[\]]/g, '')
        insert(f.type.startsWith('image/') ? `![${name}](file:${row.id})\n`
          : f.type.startsWith('video/') ? `::video{src="file:${row.id}"}\n`
          : f.type.startsWith('audio/') ? `::audio{src="file:${row.id}"}\n`
          : `[${name}](file:${row.id})\n`)
      } finally {
        setUploading(n => n - 1)
      }
    }
  }

  const textarea = (
    <MarkdownEditor ref={editor} value={value} onChange={onChange} onFiles={files => void uploadAndInsert(files)}
      placeholder={emptyHint ?? '开始写作…  [[ 插入页面链接，可直接粘贴图片'} />
  )

  return (
    <div>
      {/* No backdrop-filter here: it would become the containing block of the toolbar's fixed bottom-sheet popovers on phones. */}
      <div className={cx('mb-3 -ml-2 text-muted', mode !== 'read' && 'sticky top-12 z-10 py-1 bg-paper border-b border-line/60')}>
      <div className="flex flex-wrap items-center gap-1">
        <div className="inline-flex rounded-md bg-sunken p-0.5 mr-2">
          {(narrow ? ['read', 'write'] as BodyMode[] : ['read', 'write', 'split'] as BodyMode[]).map(m => (
            <button key={m} onClick={() => setMode(m)} className={cx('h-6 px-2.5 rounded text-xs', mode === m ? 'bg-surface text-ink shadow-sm' : 'hover:text-ink')}>
              {{ read: '阅读', write: '写作', split: '对照' }[m]}
            </button>
          ))}
        </div>
        {uploading > 0 && <span className="text-xs">上传中…</span>}
        {mode === 'read' && <Button size="sm" onClick={() => setHelp(true)} title="语法帮助"><CircleHelp size={14} /></Button>}
        <input ref={fileInput} type="file" multiple hidden onChange={e => { void uploadAndInsert([...(e.target.files ?? [])]); e.target.value = '' }} />
      </div>
      {mode !== 'read' && (
        <div className="mt-1 pl-1">
          <EditorToolbar editor={editor} onMention={() => setPicker(true)} onImage={() => fileInput.current?.click()} onView={() => setViewPicker(true)} onHelp={() => setHelp(true)} />
        </div>
      )}
      </div>
      <SyntaxHelp open={help} onClose={() => setHelp(false)} />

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
        open={picker}
        onClose={() => setPicker(false)}
        onPick={id => { setPicker(false); insert(`:page{#${id}}`) }}
        placeholder="链接到哪个页面？"
      />
      <ViewPicker open={viewPicker} onClose={() => setViewPicker(false)} onPick={viewId => { setViewPicker(false); insert(`\n::view{#${viewId}}\n`) }} />
    </div>
  )
}
