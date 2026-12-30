import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Awareness } from 'y-protocols/awareness'
import type { TextNode } from '@/shared/canvas'
import { failedText, uploadFiles } from '../../api'
import { useMe } from '../../me'
import { MarkdownEditor, type MarkdownEditorHandle } from '../doc/MarkdownEditor'
import { fileMarkdown } from '../FileBrowser'
import { NoteText } from './noteText'
import { PAUSE_MS, useBoard } from './boardApi'

/** A note grows with what is written in it, up to this height. */
const MAX_HEIGHT = 1200

/** A note being written: the page body's editor on a text of its own, written to the canvas in pauses. */
export default function NoteEditor({ item, room }: { item: TextNode, /** Height of the card around the text. */ room: number }) {
  const board = useBoard()
  const userId = useMe()?.id ?? ''
  const box = useRef<HTMLDivElement>(null)
  const editor = useRef<MarkdownEditorHandle>(null)
  const latest = useRef(item)
  latest.current = item
  const [note, setNote] = useState<{ text: NoteText, awareness: Awareness } | null>(null)
  const write = useRef(() => {})
  const content = () => box.current?.firstElementChild as HTMLElement | null | undefined

  useLayoutEffect(() => {
    const text = new NoteText(latest.current.text), awareness = new Awareness(text.doc)
    let timer: ReturnType<typeof setTimeout> | undefined
    write.current = () => {
      clearTimeout(timer)
      const { id, height } = latest.current
      const needs = Math.min(MAX_HEIGHT, (content()?.offsetHeight ?? 0) + room)
      if (!text.dirty && needs <= height) return
      board.edit({ patch: [[id, { text: text.write(), ...(needs > height ? { height: Math.ceil(needs) } : {}) }]] }, `note:${id}`)
    }
    const flush = () => write.current()
    text.text.observe((_, tr) => { if (tr.local) { clearTimeout(timer); timer = setTimeout(flush, PAUSE_MS) } })
    window.addEventListener('pagehide', flush)
    setNote({ text, awareness })
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
      board.closed(latest.current.id)
      awareness.destroy()
      text.destroy()
    }
  }, [board, room])

  useEffect(() => note?.text.arrive(item.text), [note, item.text])

  useEffect(() => {
    const el = content()
    if (!el) return
    // Outgrowing the card shows at once; the rest of the text waits for the pause.
    const ro = new ResizeObserver(() => { if (el.offsetHeight + room > latest.current.height && latest.current.height < MAX_HEIGHT) write.current() })
    ro.observe(el)
    return () => ro.disconnect()
  }, [note, room])

  const insertFiles = async (files: File[]) => {
    const place = editor.current?.awaitFiles()
    const { stored, failed } = await uploadFiles(files, p => place?.progress(p))
    // A line each: a note has no galleries.
    place?.done(stored.map(f => ({ md: fileMarkdown(f), image: false })))
    if (failed.length) board.fail(`没有传上去：${failedText(failed)}`)
  }
  return (
    <div ref={box} onBlur={() => write.current()}
      // Before the editor hears it: for a moment after each keystroke it would keep Escape for a menu not even open.
      onKeyDownCapture={e => { if (e.key === 'Escape' && !e.nativeEvent.isComposing && !document.querySelector('.cm-tooltip-autocomplete')) { e.preventDefault(); e.stopPropagation(); board.write(null) } }}
      className="canvas-note-text nodrag nopan nowheel nokey cursor-text h-full overflow-y-auto scroll-thin">
      {note && <MarkdownEditor ref={editor} text={note.text.text} awareness={note.awareness} userId={userId} scaled autoFocus placeholder="写点什么…  [[ 链接页面" onFiles={files => void insertFiles(files)} />}
    </div>
  )
}
