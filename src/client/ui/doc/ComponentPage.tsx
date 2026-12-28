import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useNavigate } from 'react-router'
import { EditorState } from '@codemirror/state'
import { drawSelection, EditorView, hoverTooltip, keymap, lineNumbers, rectangularSelection } from '@codemirror/view'
import { defaultKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { javascript } from '@codemirror/lang-javascript'
import { css } from '@codemirror/lang-css'
import { autocompletion, closeBrackets } from '@codemirror/autocomplete'
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next'
import { ArrowUpRight, Check, Copy, ExternalLink, FilePlus2, Play, ShieldAlert, Square } from 'lucide-react'
import { api } from '../../api'
import type { PageRoom } from '../../room'
import { loadRuntime, setComponentPage } from '../../components'
import { ComponentTypes } from '../../component-types'
import { useInstance } from '../../instance'
import type { Draft } from '../PageRoute'
import { PagePicker } from '../PagePicker'
import { Button, Modal } from '../primitives'
import { useMe } from '../../me'
import { nodeOf, requestNodes, useNode, useTreeVersion } from '../../store'
import { HelpButton } from './SyntaxHelp'
import { NodeIcon, ModelSuffix } from './PageMedia'
import { relabelOwn } from './MarkdownEditor'
import { pageImportAt, typeHints, typesChanged } from './typeHints'

/** server/core/code.ts CodeStatus, plus whether the reader may approve. */
export interface CodeStatus {
  approvedSha: string | null
  approvedSource: string | null
  latestSha: string | null
  canApprove: boolean
  /** Came from another workspace or a zip, and nobody has let it run yet. */
  foreign?: boolean
}

// Mid-tone colours that read on both the light and the dark theme.
const TSX_HIGHLIGHT = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword, tags.operatorKeyword], color: '#a05ad0' },
  { tag: [tags.string, tags.special(tags.string)], color: '#3f9a5d' },
  { tag: tags.comment, color: '#8b8b8b', fontStyle: 'italic' },
  { tag: [tags.number, tags.bool, tags.null], color: '#d0782c' },
  { tag: [tags.function(tags.variableName), tags.definition(tags.variableName)], color: '#3d85d8' },
  { tag: [tags.typeName, tags.className], color: '#2a9d99' },
  { tag: [tags.tagName, tags.angleBracket], color: '#d14b6b' },
  { tag: tags.propertyName, color: '#3d85d8' },
  { tag: tags.attributeName, color: '#c08a2e' },
])

/** The page behind a `myo:page/<id>` import, shown on hover like an editor's go-to-definition card. */
function ImportCard({ id, onOpen }: { id: string, onOpen: (id: string) => void }) {
  useTreeVersion()
  const node = nodeOf(id)
  useEffect(() => { if (node === undefined) requestNodes([id]) }, [id, node])
  if (node === null) return <div className="px-3 py-2 text-[13px] text-danger">页面不存在或无权查看（{id}）</div>
  return (
    <div className="flex items-center gap-2 px-3 py-2 text-[13px] font-sans max-w-80">
      {node ? <NodeIcon node={node} /> : null}
      <div className="min-w-0">
        <div className="truncate text-ink">{node ? node.title || '未命名' : '…'}{node && <ModelSuffix node={node} />}</div>
        {node && <div className="text-xs text-muted">{node.contentModel === 'tsx' ? 'React 组件' : node.contentModel === 'css' ? '样式（组件里还不能导入）' : node.contentModel === 'canvas' ? '白板' : node.contentModel === 'slides' ? '幻灯片' : node.kind === 'collection' ? '集合' : 'Markdown 页面'}</div>}
      </div>
      <button type="button" title="打开页面" onClick={() => onOpen(id)} className="ml-2 text-muted hover:text-ink"><ArrowUpRight size={15} /></button>
      <a href={`/p/${id}`} target="_blank" rel="noreferrer" title="在新标签页打开" className="text-muted hover:text-ink"><ExternalLink size={14} /></a>
    </div>
  )
}

function importHover(open: (id: string) => void) {
  return hoverTooltip((view, pos) => {
    const found = pageImportAt(view.state, pos)
    return found && {
      pos: found.from, end: found.to, above: true,
      create: () => {
        const dom = document.createElement('div')
        const root = createRoot(dom)
        root.render(<ImportCard id={found.id} onOpen={open} />)
        return { dom, destroy: () => queueMicrotask(() => root.unmount()) }
      },
    }
  })
}

/** The source of page `pageId`, a component, a style page or a canvas, edited together. */
export function Source({ room, pageId, language = 'tsx' }: { room: PageRoom, pageId: string, language?: 'tsx' | 'css' | 'canvas' }) {
  const host = useRef<HTMLDivElement>(null)
  const types = useRef<ComponentTypes | null>(null)
  const [noHints, setNoHints] = useState<string | null>(null)
  const userId = useMe()?.id ?? ''
  const { text, awareness } = room
  const navigate = useNavigate()
  const go = useRef(navigate)
  go.current = navigate
  useEffect(() => {
    const open = (id: string) => void go.current(`/p/${id}`)
    const hints = types.current = language !== 'tsx' ? null : new ComponentTypes(pageId, {
      changed: () => view.dispatch({ effects: typesChanged.of(null) }),
      failed: setNoHints,
    })
    const view = new EditorView({
      parent: host.current!,
      doc: text.toString(),
      extensions: [
        yCollab(text, relabelOwn(awareness, userId)),
        keymap.of([...yUndoManagerKeymap, ...defaultKeymap, indentWithTab]),
        language === 'css' ? [css(), autocompletion()] : language === 'canvas' ? javascript() : [javascript({ jsx: true, typescript: true }), importHover(open), typeHints({ types: hints!, pageId, canWrite: room.canWrite, open })],
        // As in VS Code: Alt and click adds a cursor, dragging with the middle button selects a rectangle.
        EditorState.allowMultipleSelections.of(true), drawSelection(),
        EditorView.clickAddsSelectionRange.of(e => e.altKey), rectangularSelection({ eventFilter: e => e.button === 1 }),
        lineNumbers(), bracketMatching(), closeBrackets(),
        syntaxHighlighting(TSX_HIGHLIGHT),
        EditorView.lineWrapping,
        EditorView.editable.of(room.canWrite),
        EditorView.contentAttributes.of({ spellcheck: 'false', autocapitalize: 'off', 'aria-label': { tsx: 'TSX 源码', css: 'CSS 源码', canvas: '白板源码' }[language] }),
        EditorView.theme({
          '&': { minHeight: '24rem', fontSize: '13.5px', background: 'var(--myo-sunken)', borderRadius: '8px' },
          '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
          '.cm-gutters': { border: 'none', background: 'transparent', color: 'var(--myo-muted)' },
          '.cm-content': { padding: '12px 4px' },
          '&.cm-focused': { outline: 'none' },
          '.cm-cursor': { borderLeftColor: 'var(--myo-ink)' },
          '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': { background: 'color-mix(in srgb, var(--myo-accent) 25%, transparent) !important' },
          '.cm-tooltip': { border: '1px solid var(--myo-line)', background: 'var(--myo-surface)', color: 'var(--myo-ink)', borderRadius: '8px', boxShadow: '0 8px 24px rgb(0 0 0 / 0.08)' },
          '.cm-tooltip-section:not(:first-child)': { borderTop: '1px solid var(--myo-line)' },
          '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-mono)', maxHeight: '16em' },
          '.cm-tooltip-autocomplete > ul > li': { padding: '2px 8px' },
          '.cm-tooltip-autocomplete > ul > li[aria-selected]': { background: 'var(--myo-accent-soft)', color: 'var(--myo-ink)' },
          '.cm-completionDetail': { marginLeft: '0.75em', color: 'var(--myo-muted)', fontStyle: 'normal' },
          '.cm-tooltip.cm-completionInfo': { padding: '0' },
          // On a phone, past the end of the list rather than over it. CodeMirror sets its place on the element.
          '.cm-completionInfo.cm-completionInfo-left-narrow, .cm-completionInfo.cm-completionInfo-right-narrow': { top: '100% !important', bottom: 'auto !important', left: '0', right: 'auto' },
          '.cm-tooltip-above .cm-completionInfo.cm-completionInfo-left-narrow, .cm-tooltip-above .cm-completionInfo.cm-completionInfo-right-narrow': { top: 'auto !important', bottom: '100% !important' },
          '.cm-diagnostic': { padding: '6px 10px', borderLeft: '3px solid var(--myo-danger)', fontFamily: 'var(--font-sans)', fontSize: '13px', width: 'max-content', maxWidth: 'min(32rem, 100vw - 2rem)' },
          '.cm-type-link': { color: 'var(--myo-accent)', textDecoration: 'underline', cursor: 'pointer', '& *': { color: 'inherit' } },
          '.cm-type-card': {
            padding: '6px 10px', width: 'max-content', maxWidth: 'min(32rem, 100vw - 2rem)', maxHeight: '16rem', overflowY: 'auto', fontFamily: 'var(--font-sans)', fontSize: '13px', lineHeight: '1.5', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
            '& code': { fontFamily: 'var(--font-mono)', fontSize: '12.5px' },
            '& p': { margin: '4px 0 0', color: 'var(--myo-ink-soft)' },
            '& button': { display: 'block', marginTop: '4px', color: 'var(--myo-accent)', cursor: 'pointer' },
          },
          '.cm-completionInfo .cm-type-card': { width: 'auto', maxWidth: 'none' },
        }),
      ],
    })
    return () => { hints?.dispose(); view.destroy() }
  }, [text, awareness, userId, room.canWrite, language, pageId])
  return (
    <div>
      <div ref={host} className="border border-line rounded-lg" />
      {noHints && (
        <p role="status" className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-muted">
          没有类型提示和检查：{noHints}。编辑、预览和保存不受影响。
          <Button size="sm" variant="outline" onClick={() => types.current?.start()}>重试</Button>
        </p>
      )}
    </div>
  )
}

/** The source as typed, run by the component runtime as if embedded in page `viewing`; rerun a moment after typing stops. */
function Preview({ source, pageId, viewing }: { source: string, pageId: string, viewing: string }) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let cleanup: (() => void) | undefined
    let live = true
    const timer = setTimeout(() => {
      void loadRuntime().then(r => { setComponentPage(viewing); return r.preview(host.current!, source, pageId) }).then(c => { if (live) cleanup = c; else c() })
    }, 300)
    return () => { live = false; clearTimeout(timer); cleanup?.() }
  }, [source, pageId, viewing])
  return <div ref={host} className="prose prose-myo max-w-none" />
}

/** Which page the preview pretends to be embedded in; null is the component's own page. */
function ViewingPageBar({ pageId, viewing, onChange }: { pageId: string, viewing: string | null, onChange: (id: string | null) => void }) {
  const [picking, setPicking] = useState(false)
  const node = useNode(viewing ?? undefined)
  return (
    <div className="mb-3 pb-2 border-b border-line flex flex-wrap items-center gap-2 text-[13px] text-muted">
      <span className="min-w-0 inline-flex items-center gap-1">
        <span className="shrink-0">正在看的页面：</span>
        {viewing && node && <NodeIcon node={node} />}
        <span className="truncate text-ink">{!viewing ? '组件自己' : node ? node.title || '未命名' : node === null ? '页面不存在或无权查看' : '…'}</span>
      </span>
      <Button size="sm" variant="outline" onClick={() => setPicking(true)}>换个页面</Button>
      {viewing && <Button size="sm" onClick={() => onChange(null)}>还原</Button>}
      <PagePicker open={picking} onClose={() => setPicking(false)} title="模拟嵌入到哪个页面" placeholder="搜索页面…"
        filter={n => n.id !== pageId} onPick={id => { setPicking(false); onChange(id) }} />
    </div>
  )
}

/** Line diff of the approved body against the current one (LCS; component sources are small). */
function lineDiff(a: string, b: string) {
  const x = a.split('\n'), y = b.split('\n')
  const dp = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1))
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--)
    dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  const out: { kind: ' ' | '-' | '+', line: string }[] = []
  let i = 0, j = 0
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { out.push({ kind: ' ', line: x[i] }); i++; j++ }
    else if (j < y.length && (i === x.length || dp[i][j + 1] >= dp[i + 1][j])) { out.push({ kind: '+', line: y[j] }); j++ }
    else { out.push({ kind: '-', line: x[i] }); i++ }
  }
  return out
}

function Review({ draft, status, current }: { draft: Draft, status: CodeStatus, current: string }) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const approved = !status.foreign && status.approvedSha !== null && status.approvedSha === status.latestSha
  const diff = useMemo(() => open ? lineDiff(status.approvedSource ?? '', current) : [], [open, status.approvedSource, current])
  const approve = async () => {
    setError('')
    try { await api(`/api/pages/${draft.data!.page.id}/approve`, { body: { sha: status.latestSha } }); setOpen(false); await draft.reload() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }
  if (approved) return <p className="text-[13px] text-muted inline-flex items-center gap-1"><Check size={14} /> 当前版本已通过审核，读者看到的就是它</p>
  return (
    <div className="rounded-lg border border-[#d9b37a] bg-[#fbf3e6] dark:bg-[#3a2f1f] px-3 py-2 text-[13px] flex flex-wrap items-center gap-2">
      <ShieldAlert size={15} className="text-[#b07a2a]" />
      <span>{status.foreign ? '这个组件来自别处，通过审核之前不会运行。它会以读者的身份运行，先看过代码再通过。' : status.approvedSha ? '最新修改还没有通过审核，读者看到的仍是上次过审的版本。' : '这个组件从未通过审核，读者那里不会运行。'}</span>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>{status.foreign ? '查看代码' : '查看改动'}</Button>
      {error && <span className="text-danger">{error}</span>}
      <Modal open={open} onClose={() => setOpen(false)} title="审核组件代码" wide>
        <div className="px-5 pb-4 space-y-3">
          <pre className="max-h-[60vh] overflow-auto text-[12.5px] leading-relaxed font-mono bg-sunken rounded-lg p-3">
            {diff.map((d, k) => <div key={k} className={d.kind === '+' ? 'bg-[#e3f4e1] dark:bg-[#1f3a24]' : d.kind === '-' ? 'bg-[#fbe4e1] dark:bg-[#40221f] line-through decoration-1' : ''}>{d.kind} {d.line}</div>)}
          </pre>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setOpen(false)}>关闭</Button>
            {status.canApprove
              ? <Button variant="solid" onClick={() => void approve()}>通过，让这个版本生效</Button>
              : <span className="text-[13px] text-muted self-center">只有实例所有者可以审核</span>}
          </div>
        </div>
      </Modal>
    </div>
  )
}

/**
 * A React component page: source on one side, the live preview on the other (stacked on narrow screens). The
 * preview runs the source as typed; under TSX_MODE=review it starts only when asked (spec: page components).
 */
export function ComponentWorkbench({ draft, room }: { draft: Draft, room: PageRoom | null }) {
  const data = draft.data!
  const { code: policy } = useInstance()
  const status = (data as unknown as { code?: CodeStatus }).code
  const source = room?.ready ? room.value : data.slots.main ?? ''
  const blocked = policy.safe ? '实例处于安全模式，不运行组件' : policy.mode === 'off' ? '此实例未启用 TSX（TSX_MODE=off），组件不会运行' : ''
  const auto = policy.mode === 'dangerously-full-access' && !status?.foreign
  const [running, setRunning] = useState(auto)
  const [picking, setPicking] = useState(false)
  const [copied, setCopied] = useState(false)
  const [viewing, setViewing] = useState<string | null>(null)
  useEffect(() => { setRunning(auto) }, [auto])

  const insertImport = (id: string) => {
    if (!room?.ready) return
    const name = 'Page' + id.slice(-4)
    room.text.insert(0, `import ${name} from 'myo:page/${id}'\n`)
  }
  const copyEmbed = async () => {
    await navigator.clipboard.writeText(`::include{#${data.page.id}}`)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        {room?.canWrite && <Button size="sm" variant="outline" onClick={() => setPicking(true)}><FilePlus2 size={14} /> 导入页面</Button>}
        <Button size="sm" variant="outline" onClick={() => void copyEmbed()}>{copied ? <Check size={14} /> : <Copy size={14} />} 复制嵌入写法</Button>
        {!blocked && (
          <Button size="sm" variant={running ? 'outline' : 'solid'} onClick={() => setRunning(r => !r)}>
            {running ? <><Square size={13} /> 停止预览</> : <><Play size={13} /> 运行预览</>}
          </Button>
        )}
        <span className="text-muted">TSX_MODE：{policy.mode}</span>
        <HelpButton model="tsx" />
      </div>
      {(policy.mode === 'review' || (status?.foreign && !blocked)) && status && <Review draft={draft} status={status} current={source} />}
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        {room?.ready ? <Source room={room} pageId={data.page.id} /> : <pre className="min-h-[24rem] bg-sunken rounded-lg p-3 text-[13px] font-mono whitespace-pre-wrap">{source}</pre>}
        <div className="rounded-lg border border-line p-4 min-h-[8rem]">
          {blocked ? <p className="text-[13px] text-muted">{blocked}</p>
            : running ? <><ViewingPageBar pageId={data.page.id} viewing={viewing} onChange={setViewing} /><Preview source={source} pageId={data.page.id} viewing={viewing ?? data.page.id} /></>
              : <p className="text-[13px] text-muted">{!auto
                ? '没有通过审核的代码，预览不会自动运行。预览以你的身份运行这段代码，它能做你能做的任何事，包括让自己通过审核：运行前先看过代码。'
                : '点「运行预览」查看效果。'}</p>}
        </div>
      </div>
      <PagePicker open={picking} onClose={() => setPicking(false)} title="导入页面" placeholder="搜索要导入的页面"
        onPick={id => { setPicking(false); insertImport(id) }} />
    </div>
  )
}
