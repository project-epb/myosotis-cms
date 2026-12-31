import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react'
import { EditorView } from '@codemirror/view'
import { useNavigate, useSearchParams } from 'react-router'
import { Check, ChevronDown, CircleHelp, ImageDown, Presentation, X } from 'lucide-react'
import { api, uploadFiles, type FailedUpload, type FileRow, type UploadProgress } from '../../api'
import { Markdown } from '../Markdown'
import { PagePicker } from '../PagePicker'
import { fileRef } from '@/shared/file-ref'
import { FilePicker, fileMarkdown } from '../FileBrowser'
import { ViewPicker } from '../collection/ViewPicker'
import { Button, Modal, Popover, cx, useMediaQuery } from '../primitives'
import { MarkdownEditor, type GalleryClick, type ImageClick, type IncludeClick, type MarkdownEditorHandle, type MentionClick, type SlashCommand } from './MarkdownEditor'
import type { IncludeParts } from '@/shared/include'
import type { IncludeForm } from '@/shared/include-form'
import { IncludePanel, paramsOf } from './IncludePanel'
import { adminIncludeLoader } from '../../compose'
import { MentionMenu } from './MentionMenu'
import { GalleryPanel, ImagePanel } from './PicturePanels'
import { BLOCKS, EditorToolbar } from './EditorToolbar'
import { createPageOptimistic, useUnsent } from '../../newPages'
import { useNode, wsApi } from '../../store'
import { CLICKABLE, SplitView, type SplitHandle } from './SplitView'
import { stuckTo } from './split-blocks'
import { SyntaxHelp } from './SyntaxHelp'
import { usePaced } from './paced'
import { useInPeek, usePageLink } from '../peek'
import { usePageRoom, type PageRoom } from '../../room'
import { useMe } from '../../me'
import { SPLIT_WAYS, setEditLayout, useBodySource, useEditLayout, type EditLayout, type SplitWay } from '../../prefs'
import { refuseEdit, useReadOnly } from '../../readOnly'
import type { PageProperties } from '@/shared/page-properties'
import { level } from '@/shared/model'
import type { Draft } from '../PageRoute'
import { toggleSlides } from '../slides/asSlides'
import { AllSlides, CurrentSlide, ShowButtons, useStartShow } from '../slides/SlidesPreview'
import { isHidden, looksLikeSlides, parseDeck, slideAt } from '@/shared/slides'

export type BodyMode = 'write' | 'read'

// Body images not stored here: ![alt](http…) or ![alt](data:…), optionally <bracketed> or with a title.
const EXTERNAL_IMAGE = /!\[[^\]]*\]\(\s*<?((?:https?:\/\/|data:)[^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g
const externalImages = (md: string) => [...new Set([...md.matchAll(EXTERNAL_IMAGE)].map(m => m[1]))]

const MODE_PARAM = 'mode'
const isMode = (v: string | null): v is BodyMode => v === 'write' || v === 'read'

/**
 * The page's body mode lives in `?mode=write` (reading is the bare URL), pushed on each switch so the back
 * button returns to the previous mode and a reload keeps editing. A page opening empty starts writing, recorded with
 * replace. A peek keeps its mode in state: the URL's `mode` belongs to the page underneath.
 */
function useBodyMode(empty: boolean): [BodyMode, (m: BodyMode | ((m: BodyMode) => BodyMode)) => void] {
  const inPeek = !!useInPeek()
  const [params, setParams] = useSearchParams()
  const [local, setLocal] = useState<BodyMode>(empty ? 'write' : 'read')
  const fromUrl = params.get(MODE_PARAM)
  const mode = inPeek ? local : isMode(fromUrl) ? fromUrl : 'read'
  useEffect(() => {
    if (!inPeek && empty && !fromUrl) setParams(prev => withMode(prev, 'write'), { replace: true })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- decided once, when the page opens
  const set = useCallback((next: BodyMode | ((m: BodyMode) => BodyMode)) => {
    if (inPeek) return setLocal(next)
    const prev = new URLSearchParams(window.location.search)
    const cur = prev.get(MODE_PARAM), from = isMode(cur) ? cur : 'read'
    const m = typeof next === 'function' ? next(from) : next
    // Re-picking the current mode must not add a history entry.
    if (m !== from) setParams(withMode(prev, m))
  }, [inPeek, setParams])
  return [mode, set]
}

function withMode(prev: URLSearchParams, m: BodyMode) {
  const next = new URLSearchParams(prev)
  if (m === 'read') next.delete(MODE_PARAM)
  else next.set(MODE_PARAM, m)
  return next
}

/** The page's room, opened by the page so its top bar can show the connection too. */
export function useDraftRoom(draft: Draft, enabled = true) {
  const data = draft.data!
  const me = useMe()
  return usePageRoom(data.page.id, data.access >= level('edit'), me && { id: me.id, name: me.name }, enabled, !!useUnsent(data.page.id))
}

/** The page's own properties, for `:prop`. Rebuilt from their text, so typing elsewhere on the page does not expand the body again. */
export function useOwnProperties(draft: Draft) {
  const own = JSON.stringify({ schema: draft.data!.collection?.schema ?? null, props: draft.draft.props ?? draft.data!.slots.props ?? {} })
  return useMemo(() => JSON.parse(own) as PageProperties, [own])
}

/** The page's body, live from its room; saving (⌘S) still flushes the page's other unsaved fields. */
export function PageBody({ draft, room, emptyHint, slides }: { draft: Draft, room: PageRoom | null, emptyHint?: string, slides?: boolean }) {
  const data = draft.data!
  const me = useMe()
  const properties = useOwnProperties(draft)
  return <BodyEditor slides={slides} onAsSlides={data.page.kind === 'page' && data.access >= level('edit') ? () => toggleSlides(draft) : undefined} properties={properties} room={room} saved={data.slots.main ?? ''} userId={me?.id ?? ''} pageId={data.page.id} onSave={() => void draft.save()} emptyHint={emptyHint} />
}

/** The body beside its source. */
const Preview = ({ md, ...rest }: ComponentProps<typeof Markdown>) => <Markdown {...rest} md={usePaced(md)} />

/**
 * Body with read / write / split modes, live from the page's room. Writing uses the CodeMirror editor: `[[`
 * completes page mentions, pasted or dropped files upload and insert `![](upload:<id>)`, the toolbar's file picker
 * inserts stored files, and clicking a mention chip opens its menu. Until the room is ready
 * the saved body (`saved`) is shown.
 */
export function BodyEditor({ room, saved, userId, onSave, emptyHint, pageId, properties, slides, onAsSlides }: { /** The body is slides (shared/slides.ts). */ slides?: boolean, /** Makes the page slides; offered when its body reads like them. */ onAsSlides?: () => void, properties?: PageProperties, room: PageRoom | null, saved: string, userId: string, onSave: () => void, emptyHint?: string, pageId?: string }) {
  const value = room?.ready ? room.value : saved
  // Pages with content open for reading, empty ones for writing.
  const [picked, pick] = useBodyMode(!value.trim())
  // Read-only: the body as it is, without an editor that would not take a word.
  const readOnly = !!useReadOnly()
  const mode = readOnly ? 'read' : picked
  const setMode = useCallback((m: Parameters<typeof pick>[0]) => { if (m === 'read' || !refuseEdit()) pick(m) }, [pick])
  const [picker, setPicker] = useState(false)
  const [help, setHelp] = useState(false)
  const [viewPicker, setViewPicker] = useState(false)
  const [uploading, setUploading] = useState<UploadProgress | null>(null)
  const [notUploaded, setNotUploaded] = useState<FailedUpload[]>([])
  const editor = useRef<MarkdownEditorHandle>(null)
  const source = useBodySource(), layout = useEditLayout()
  // Side-by-side needs width; on narrow screens the editor is alone.
  const narrow = useMediaQuery('(max-width: 1023px)')
  const [filePicker, setFilePicker] = useState(false)
  const [mention, setMention] = useState<MentionClick | null>(null)
  // 「换一个页面」 from the mention menu: the picker then replaces that mention instead of inserting.
  const [repointing, setRepointing] = useState<MentionClick | null>(null)
  const [include, setInclude] = useState<IncludeClick | null>(null)
  // 「换一个页面」 from an include's panel: the picker then rewrites that include.
  const [repointingInclude, setRepointingInclude] = useState<{ m: IncludeClick, next: IncludeParts, form: IncludeForm } | null>(null)
  const [gallery, setGallery] = useState<GalleryClick | null>(null)
  const [image, setImage] = useState<ImageClick | null>(null)
  /** The file picker is filling the gallery just inserted. */
  const [filling, setFilling] = useState(false)
  const pageLink = usePageLink()
  const navigate = useNavigate()
  const [line, setLine] = useState(0)
  const slidesLike = useMemo(() => !slides && !readOnly && looksLikeSlides(value), [slides, readOnly, value])
  const startShow = useStartShow(pageId ?? '')
  const show = (at: number) => navigate(startShow(at))
  /** From the slide being written, or the first. */
  const showHere = (presenter: boolean) => {
    const all = parseDeck(value).slides, here = mode === 'read' ? 0 : slideAt(all, line)
    const at = all.slice(0, here).filter(s => !isHidden(s)).length
    if (presenter) startShow(at, true)
    else show(at)
  }
  const bar = useRef<HTMLDivElement>(null), reading = useRef<HTMLDivElement>(null), split = useRef<SplitHandle>(null)
  const columns = mode === 'write' && !narrow && layout !== 'alone', paned = columns && !slides
  // The panes scroll by themselves, so the page's own scroll does not carry the place across. Read while rendering:
  // what was on screen is still there, however the mode was changed (a button, a key, going back).
  const before = useRef(paned), place = useRef<number | null>(null)
  if (before.current !== paned) {
    before.current = paned
    const line = bar.current?.getBoundingClientRect().bottom ?? 0, view = editor.current?.view()
    if (!paned) place.current = split.current?.place() ?? null
    else if (view) place.current = view.documentTop < line - 1 ? view.lineBlockAtHeight(line - view.documentTop).from : null
    else if (reading.current) {
      const top = Math.max(line, 60), at = [...reading.current.querySelectorAll('[data-myo-at]')]
      const el = reading.current.getBoundingClientRect().top < top - 1 ? at.find(el => el.getBoundingClientRect().bottom > top) : undefined
      place.current = el ? Number(el.getAttribute('data-myo-at')!.split('-')[0]) : null
    } else place.current = null
  }
  useEffect(() => {
    if (paned || place.current === null) return
    // The next frame: the editor is made in an effect, which Strict Mode runs twice.
    const frame = requestAnimationFrame(() => {
      const at = place.current!, view = editor.current?.view()
      place.current = null
      if (view) return view.dispatch({ effects: EditorView.scrollIntoView(Math.min(at, view.state.doc.length), { y: 'start', yMargin: 56 + bar.current!.offsetHeight }) })
      const el = [...reading.current?.querySelectorAll<HTMLElement>('[data-myo-at]') ?? []].find(el => Number(el.getAttribute('data-myo-at')!.split('-')[1]) > at)
      if (el) (reading.current!.closest('.peek-panel') ?? window).scrollBy({ top: el.getBoundingClientRect().top - 72, behavior: 'instant' })
    })
    return () => cancelAnimationFrame(frame)
  }, [paned])

  const external = mode === 'read' ? [] : externalImages(value)
  const [importing, setImporting] = useState(false)
  const [creating, setCreating] = useState<null | ChildKind>(null)
  const [including, setIncluding] = useState(false)
  const pageKind = useNode(pageId)?.kind
  const [imported, setImported] = useState<{ done: number, failed: { url: string, error: string }[] } | null>(null)

  // Each external image is stored as a file, then each image using it is rewritten to upload:<id> in one undoable
  // edit. Failures (hotlink protection, 404, over 50 MB) keep their URL.
  const importExternal = async () => {
    setImporting(true); setImported(null)
    const map = new Map<string, string>(), failed: { url: string, error: string }[] = []
    for (const url of external) {
      try { map.set(url, fileRef(await api<FileRow>(wsApi('/files/import'), { body: { url } }))) }
      catch (e) { failed.push({ url, error: e instanceof Error ? e.message : String(e) }) }
    }
    // Replace whole image syntax, not the bare URL, so a plain link to the same address is left alone.
    const edits = new Map<string, string>()
    for (const m of value.matchAll(EXTERNAL_IMAGE)) { const to = map.get(m[1]); if (to) edits.set(m[0], m[0].replace(m[1], to)) }
    editor.current?.replaceEach(edits)
    setImported({ done: map.size, failed })
    setImporting(false)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); onSave() }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') { e.preventDefault(); setMode(m => m === 'read' ? 'write' : 'read') }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onSave, setMode])

  const insert = (text: string) => editor.current?.insert(text)
  // The picker inserts a new mention unless it was opened by 「换一个页面」.
  const openPicker = useCallback(() => { setRepointing(null); setPicker(true) }, [])

  const written = (files: { id: string, name: string, mime: string }[]) => files.map(f => ({ md: fileMarkdown(f), image: f.mime.startsWith('image/') }))

  const uploadAndInsert = async (files: File[]) => {
    const place = editor.current?.awaitFiles()
    setNotUploaded([])
    const { stored, failed } = await uploadFiles(files, p => { setUploading(p); place?.progress(p) })
    // Together, for several images make a gallery.
    place?.done(written(stored))
    setUploading(null)
    if (failed.length) setNotUploaded(failed)
  }

  const insertBlock = useCallback((b: typeof BLOCKS[number]) => {
    if (b.slash !== 'gallery') return editor.current?.block(b.text, b.select)
    editor.current?.insertGallery()
    setFilling(true)
    setFilePicker(true)
  }, [])

  // Typing `/` beats hunting for symbols or the toolbar on a phone keyboard.
  const slash = useMemo<SlashCommand[]>(() => {
    const ed = () => editor.current
    return [
      ...(slides ? [
        { name: 'slide', label: '新的一页', keywords: 'page 分页 幻灯片', run: () => ed()?.insert('\n---\n\n') },
        { name: 'clicks', label: '逐步出现', keywords: 'click step 动画', run: () => ed()?.insert('\n:::clicks\n- \n:::\n') },
      ] : []),
      ...[1, 2, 3].map(n => ({ name: `h${n}`, label: `${n} 级标题`, keywords: 'heading 标题', run: () => ed()?.linePrefix('#'.repeat(n) + ' ') })),
      { name: 'list', label: '无序列表', keywords: 'bullet', run: () => ed()?.linePrefix('- ') },
      { name: 'ol', label: '有序列表', keywords: 'numbered', run: () => ed()?.linePrefix('1. ') },
      { name: 'todo', label: '待办', keywords: 'task checkbox', run: () => ed()?.linePrefix('- [ ] ') },
      { name: 'quote', label: '引用', run: () => ed()?.linePrefix('> ') },
      ...BLOCKS.map(b => ({ name: b.slash, label: b.label, run: () => insertBlock(b) })),
      { name: 'page', label: '页面链接', keywords: 'mention link 提及', run: () => openPicker() },
      { name: 'include', label: '嵌入页面', keywords: 'embed template 模板 组件', run: () => setIncluding(true) },
      ...(pageId ? [{ name: 'component', label: '新建 React 组件并嵌入', keywords: 'tsx react 组件', run: () => setCreating('component' as const) }] : []),
      { name: 'collection', label: '嵌入集合视图', keywords: 'view database 数据库', run: () => setViewPicker(true) },
      { name: 'image', label: '图片 / 文件', keywords: 'file upload 上传', run: () => setFilePicker(true) },
      ...(pageId ? [{ name: 'new', label: '新建子页面', keywords: 'page 子页面', run: () => setCreating('page' as const) }] : []),
      // A collection inside a collection has no meaning, same rule as the sidebar.
      ...(pageId && pageKind !== 'collection' ? [{ name: 'new-collection', label: '新建子集合', keywords: 'database 数据库', run: () => setCreating('collection' as const) }] : []),
    ]
  }, [pageId, pageKind, openPicker, insertBlock, slides])

  const textarea = room?.ready
    ? <MarkdownEditor ref={editor} text={room.text} awareness={room.awareness} userId={userId} readOnly={!room.canWrite} source={source} slides={slides} covered={() => stuckTo(bar.current!)} onCursor={slides ? setLine : undefined} onUpdate={paned ? u => split.current?.onUpdate(u) : undefined}
        onFiles={files => void uploadAndInsert(files)} onMention={setMention} onInclude={setInclude} onGallery={setGallery} onImage={room.canWrite ? setImage : undefined} slash={slash} placeholder={emptyHint ?? '开始写作…  [[ 插入页面链接，/ 插入块，可直接粘贴图片'} />
    : <div className="min-h-80 text-muted text-sm">正在连接…</div>

  return (
    <div>
      {/* No backdrop-filter here: it would become the containing block of the toolbar's fixed bottom-sheet popovers on phones. */}
      <div ref={bar} className={cx(!paned && 'mb-3', '-mx-2 pr-2 text-muted', mode !== 'read' && 'sticky top-12 z-10 py-1 bg-paper border-b border-line/60')}>
      <div className="flex flex-wrap items-center gap-1">
        <div className="inline-flex rounded-md bg-sunken p-0.5 mr-2">
          {(['read', 'write'] as BodyMode[]).map(m => m === 'write' && mode === m && !narrow ? <Layouts key={m} layout={layout} slides={slides} className={MODE_ON} /> : (
            <button key={m} onClick={() => setMode(m)} className={cx('h-6 px-2.5 rounded text-xs', mode === m ? MODE_ON : 'hover:text-ink')}>
              {{ read: '阅读', write: '编辑' }[m]}
            </button>
          ))}
        </div>
        {slides && value.trim() && <ShowButtons onShow={showHere} />}
        {slidesLike && onAsSlides && <span className="inline-flex items-center gap-1 text-xs">这看起来是幻灯片 <Button size="sm" onClick={onAsSlides} className="text-accent"><Presentation size={14} /> 作为幻灯片</Button></span>}
        {uploading && <span className="text-xs">正在上传{uploading.of > 1 ? ` ${uploading.at} / ${uploading.of}` : '…'}</span>}
        {(external.length > 0 || importing) && (
          <Button size="sm" disabled={importing} onClick={() => void importExternal()} title="把外链图片和 data: 图片存进文件库，换成 upload: 引用">
            <ImageDown size={14} /> {importing ? '转存中…' : `转存外链图片（${external.length}）`}
          </Button>
        )}
        {mode === 'read' && <Button size="sm" onClick={() => setHelp(true)} title="语法帮助"><CircleHelp size={14} /></Button>}
      </div>
      {mode !== 'read' && (
        <div className="mt-1 pl-1">
          <EditorToolbar editor={editor} onMention={openPicker} onBlock={insertBlock} onImage={() => setFilePicker(true)} onView={() => setViewPicker(true)} onHelp={() => setHelp(true)} />
        </div>
      )}
      {notUploaded.length > 0 && (
        <div role="alert" className="mt-1 ml-2 flex items-start gap-2 text-xs text-danger">
          <div className="flex-1 min-w-0">{notUploaded.length} 个文件没有传上去：{notUploaded.map((f, i) => <div key={i} className="truncate">{f.name}（{f.error}）</div>)}</div>
          <button onClick={() => setNotUploaded([])} aria-label="关闭" className="text-muted hover:text-ink"><X size={13} /></button>
        </div>
      )}
      {imported && (
        <div className="mt-1 ml-2 flex items-start gap-2 text-xs">
          <div className="flex-1 min-w-0">
            转存 {imported.done} 张{imported.failed.length ? `，${imported.failed.length} 张失败：` : ''}
            {imported.failed.map(f => <div key={f.url} className="truncate text-danger" title={f.url}>{f.url.startsWith('data:') ? f.url.slice(0, 40) + '…' : f.url}（{f.error}）</div>)}
          </div>
          <button onClick={() => setImported(null)} aria-label="关闭" className="hover:text-ink"><X size={13} /></button>
        </div>
      )}
      </div>
      <SyntaxHelp model={slides ? 'slides' : 'markdown'} open={help} onClose={() => setHelp(false)} />

      {mode === 'read' && (value.trim()
        ? slides ? <AllSlides md={value} pageId={pageId!} properties={properties} onShow={show} />
        : <div ref={reading} onDoubleClick={e => { if (!(e.target as Element).closest(CLICKABLE)) setMode('write') }}><Markdown md={value} toc pageId={pageId} properties={properties} live={room?.ready ? room : undefined} /></div>
        : <button onClick={() => setMode('write')} className="text-muted/70 font-body text-[1.0625rem]">空白页面，点击开始写作</button>)}
      {mode === 'write' && !columns && textarea}
      {columns && slides && (
        <div data-split className="grid grid-cols-2 gap-8">
          <div className="border-r border-line pr-8">{textarea}</div>
          <div><CurrentSlide md={value} pageId={pageId!} properties={properties} line={line} /></div>
        </div>
      )}
      {paned && (
        <SplitView ref={split} bar={bar} editor={editor} start={place.current} way={layout} left={textarea}
          right={shown => <Preview md={value} toc pageId={pageId} properties={properties} live={room?.ready ? room : undefined} onShown={shown} onJump={el => split.current?.show(el)} />} />
      )}

      <PagePicker
        open={picker}
        onClose={() => setPicker(false)}
        onPick={id => {
          setPicker(false)
          if (repointing) { editor.current?.editMention(repointing, { id }) }
          else insert(`:page{#${id}}`)
        }}
        title={repointing ? '换一个页面' : '插入页面链接'}
        placeholder="搜索页面…"
      />
      <FilePicker open={filePicker} images={filling} onClose={() => { setFilePicker(false); setFilling(false) }}
        onPick={f => { setFilePicker(false); setFilling(false); editor.current?.insertFiles(written([f])) }}
        onUpload={async files => { setFilePicker(false); setFilling(false); void uploadAndInsert(files) }} />
      {gallery && (
        <GalleryPanel key={gallery.range.from} gallery={gallery} canWrite={!!room?.canWrite} onClose={() => setGallery(null)}
          onSave={next => { setGallery(null); editor.current?.editGallery(gallery, next) }}
          onDelete={() => { setGallery(null); editor.current?.editGallery(gallery, 'delete') }}
          onUnwrap={() => { setGallery(null); editor.current?.editGallery(gallery, 'unwrap') }} />
      )}
      {image && <ImagePanel image={image} onClose={() => setImage(null)} onSave={next => { setImage(null); editor.current?.editImage(image, next) }} />}
      <MentionMenu
        mention={mention}
        canWrite={!!room?.canWrite}
        onClose={() => setMention(null)}
        onOpen={id => { setMention(null); pageLink(id).onClick() }}
        onRepoint={m => { setMention(null); setRepointing(m); setPicker(true) }}
        onLabel={(m, label) => { setMention(null); editor.current?.editMention(m, { label }) }}
        onDelete={m => { setMention(null); editor.current?.editMention(m, null) }}
      />
      {pageId && (
        <NewChild kind={creating} onClose={() => setCreating(null)}
          onCreate={(kind, title) => {
            setCreating(null)
            if (kind === 'component') insert(`\n::include{#${createPageOptimistic(pageId, 'page', title || '新组件', 'tsx')}}\n`)
            else insert(`:page{#${createPageOptimistic(pageId, kind, title)}}`)
          }} />
      )}
      <PagePicker open={including} onClose={() => {
        setIncluding(false)
        // No other page after all: what was typed in the panel is still kept.
        if (repointingInclude) editor.current?.editInclude(repointingInclude.m, repointingInclude.next, repointingInclude.form)
        setRepointingInclude(null)
      }} title={repointingInclude ? '换一个嵌入的页面' : '嵌入页面'} placeholder="搜索要嵌入的页面"
        onPick={id => {
          setIncluding(false)
          if (repointingInclude) { editor.current?.editInclude(repointingInclude.m, { ...repointingInclude.next, ref: id }, repointingInclude.form); setRepointingInclude(null) }
          else {
            const m = editor.current?.insertInclude(id)
            // Its parameters are asked for right away; a page without any is just inserted.
            if (m) void adminIncludeLoader(id).then(t => { if (paramsOf(t)?.params.length) setInclude(open => open ?? m) }, () => {})
          }
        }} />
      <IncludePanel
        include={include}
        canWrite={!!room?.canWrite}
        onClose={() => setInclude(null)}
        onOpen={id => { setInclude(null); pageLink(id).onClick() }}
        onRepoint={(m, next, form) => { setInclude(null); setRepointingInclude({ m, next, form }); setIncluding(true) }}
        onSave={(m, next, form) => { setInclude(null); editor.current?.editInclude(m, next, form) }}
        onDelete={m => { setInclude(null); editor.current?.editInclude(m, null) }}
      />
      <ViewPicker open={viewPicker} onClose={() => setViewPicker(false)} onPick={viewId => { setViewPicker(false); insert(`\n::view{#${viewId}}\n`) }} />
    </div>
  )
}

/** The mode in use, in the row of modes. */
const MODE_ON = 'bg-surface text-ink shadow-sm'

const ALONE = { name: '单栏源码', about: '不显示预览' }

/** 「编辑」 while it is in use: pressed again it offers what is beside the source. Last in the row, so its arrow moves nothing. */
function Layouts({ layout, slides, className }: { layout: EditLayout, /** Beside their source is one slide, which does not scroll. */ slides?: boolean, className: string }) {
  const [open, setOpen] = useState(false)
  const beside: SplitWay[] = slides ? [layout === 'alone' ? 'cut' : layout] : Object.keys(SPLIT_WAYS) as SplitWay[]
  const about = (l: EditLayout) => l === 'alone' ? ALONE : slides ? { name: '带预览', about: '旁边显示正在写的这一页' } : SPLIT_WAYS[l]
  return (
    <span className="inline-flex">
      <button type="button" aria-haspopup="menu" aria-expanded={open} title={`布局：${about(layout).name}`} onClick={() => setOpen(true)} className={cx('inline-flex items-center gap-0.5 h-6 pl-2.5 pr-1.5 rounded text-xs', className)}>
        编辑<ChevronDown size={12} className="text-muted" />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} className="w-80">
        <div role="menu" aria-label="编辑时的布局">
          {[...beside, 'alone' as const].map(w => (
            <Fragment key={w}>
            {w === 'alone' && <div role="separator" className="my-1 border-t border-line" />}
            <button type="button" role="menuitemradio" aria-checked={w === layout} onClick={() => { setEditLayout(w); setOpen(false) }} className="w-full flex items-start gap-2 px-2.5 py-1.5 rounded hover:bg-sunken text-left">
              <Check size={14} className={cx('mt-0.5 shrink-0 text-accent', w !== layout && 'invisible')} />
              <span><span className="block text-sm">{about(w).name}</span><span className="block text-xs text-muted">{about(w).about}</span></span>
            </button>
            </Fragment>
          ))}
        </div>
      </Popover>
    </span>
  )
}

type ChildKind = 'page' | 'collection' | 'component'
const CHILD_TITLE: Record<ChildKind, string> = { page: '新建子页面', collection: '新建子集合', component: '新建 React 组件' }

/**
 * Title for a child created from `/new` and friends; the page is made under this one and linked where the cursor
 * was, or for `/component` embedded there.
 */
function NewChild({ kind, onClose, onCreate }: { kind: ChildKind | null, onClose: () => void, onCreate: (kind: ChildKind, title: string) => void }) {
  const [title, setTitle] = useState('')
  // Always mounted, so closing can animate; the last kind keeps the heading while it does.
  const last = useRef(kind)
  if (kind) last.current = kind
  useEffect(() => { if (kind) setTitle('') }, [kind])
  return (
    <Modal open={!!kind} onClose={onClose} title={CHILD_TITLE[last.current ?? 'page']}>
      <form className="px-5 pb-4 flex gap-2" onSubmit={e => { e.preventDefault(); if (kind) onCreate(kind, title.trim()) }}>
        <input autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder="标题（可留空）"
          className="flex-1 min-w-0 h-9 rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-accent" />
        <Button variant="solid" type="submit">创建</Button>
      </form>
    </Modal>
  )
}
