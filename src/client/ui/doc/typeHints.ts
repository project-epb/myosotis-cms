import { Prec, StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state'
import { activateHover, closeHoverTooltips, Decoration, EditorView, hasHoverTooltips, hoverTooltip, keymap, showTooltip, ViewPlugin, type DecorationSet, type Tooltip, type ViewUpdate } from '@codemirror/view'
import { acceptCompletion, autocompletion, insertCompletionText, pickedCompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { linter } from '@codemirror/lint'
import type { Candidate, Definition, Description, Hover, Signature, Target } from '../../../component-types/environment'
import type { ComponentTypes, Questions } from '../../component-types'
import { pagesTitled } from '../PagePicker'

// Shows in a component's source editor what the type environment knows (spec: 2026-12-27-component-types).

/** An answer about the source as it is; null if it has changed by the time the answer is here. */
type Ask = <K extends keyof Questions>(view: EditorView, question: K, ...args: Parameters<Questions[K]>) => Promise<ReturnType<Questions[K]> | null>
type GoTo = (view: EditorView, target: Target) => void

export function typeHints({ types, pageId, canWrite, open }: { types: ComponentTypes, pageId: string, canWrite: boolean, open: (pageId: string) => void }): Extension {
  const ask: Ask = async (view, question, ...args) => {
    const doc = view.state.doc
    const answer = await types.ask(doc.toString(), question, ...args)
    return view.state.doc === doc ? answer : null
  }
  const goTo: GoTo = (view, { page, from, to }) => {
    if (page) return open(page)
    view.dispatch({ selection: { anchor: from, head: to }, effects: [EditorView.scrollIntoView(from, { y: 'center' }), closeHoverTooltips] })
    view.focus()
  }
  return [problems(ask), cards(ask, goTo), definitionLinks(ask, goTo), canWrite ? [completion(ask, pageId), parameterHints(ask)] : []]
}

// ---- problems ----

/** Imported pages declare something else now: the source is checked again though it is the same. */
export const typesChanged = StateEffect.define<null>()

const problems = (ask: Ask) => linter(async view => (await ask(view, 'problems') ?? []).map(p => ({ ...p, severity: 'error' })), {
  delay: 400, needsRefresh: u => u.transactions.some(tr => tr.effects.some(e => e.is(typesChanged))),
})

// ---- cards ----

const PAGE_IMPORT = /(['"])myo:page\/([0-9A-HJKMNP-TV-Z]{26})\1/g
/** The `myo:page/<id>` path written around `pos`. */
export function pageImportAt(state: EditorState, pos: number) {
  const line = state.doc.lineAt(pos)
  for (const m of line.text.matchAll(PAGE_IMPORT)) {
    const from = line.from + m.index, to = from + m[0].length
    if (pos >= from && pos <= to) return { id: m[2], from, to }
  }
  return null
}

/** The JSDoc tags worth showing. */
const TAGS: Record<string, string> = { default: '默认值', deprecated: '已弃用', param: '参数', returns: '返回', example: '示例' }

function card(d: Description, goTo?: () => void) {
  const dom = document.createElement('div')
  dom.className = 'cm-type-card'
  const add = (tag: string, text: string) => dom.appendChild(Object.assign(document.createElement(tag), { textContent: text }))
  add('code', d.signature)
  if (d.text) add('p', d.text)
  for (const t of d.tags) if (TAGS[t.name]) add('p', t.text ? `${TAGS[t.name]}：${t.text}` : TAGS[t.name])
  if (goTo) Object.assign(add('button', '转到定义'), { type: 'button', onclick: goTo })
  return dom
}

function cards(ask: Ask, goTo: GoTo): Extension {
  const show = (view: EditorView, h: Hover | null): Tooltip | null => h && {
    pos: h.from, end: h.to, above: true, create: () => ({ dom: card(h, h.target ? () => goTo(view, h.target!) : undefined) }),
  }
  /** What is at the place tapped, while its cards open. CodeMirror loses a card it has to wait for when the tap moves the cursor meanwhile. */
  let tapped: Hover | null = null
  let touchedAt = -Infinity
  const hovers = hoverTooltip((view, pos) => {
    // An import's path has a card of its own.
    if (pageImportAt(view.state, pos)) return null
    // Browsers follow a tap with mouse events of their own, which would bring back a card just closed.
    if (performance.now() - touchedAt < 1000) return show(view, tapped)
    return ask(view, 'hover', pos).then(h => show(view, h))
  })
  // Touch has no hover: a tap brings up every card there is for the place, until the next touch or edit.
  const taps = ViewPlugin.define(view => {
    let start: PointerEvent | null = null
    const down = (e: PointerEvent) => {
      start = null
      if (e.pointerType !== 'touch' || (e.target as Element).closest('.cm-tooltip')) return
      if (hasHoverTooltips(view.state)) view.dispatch({ effects: closeHoverTooltips })
      if (view.contentDOM.contains(e.target as Node)) start = e
    }
    const up = (e: PointerEvent) => {
      if (e.pointerType === 'touch') touchedAt = performance.now()
      if (!start || Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > 10 || e.timeStamp - start.timeStamp > 500) return
      const from = start, pos = posUnder(view, e)
      if (pos !== null) void ask(view, 'hover', pos).then(hover => {
        // Touched again since.
        if (start !== from) return
        tapped = hover
        touchedAt = performance.now()
        activateHover(view, pos, 1, { until: tr => tr.docChanged })
        tapped = null
      })
    }
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('pointerup', up, true)
    return {
      destroy() {
        start = null
        document.removeEventListener('pointerdown', down, true)
        document.removeEventListener('pointerup', up, true)
      },
    }
  })
  return [hovers, taps]
}

// ---- going to a definition ----

const MAC = /Mac|iP/.test(navigator.platform)
const modifier = (e: MouseEvent | KeyboardEvent) => MAC ? e.metaKey : e.ctrlKey

/** The position in the text under a pointer; null beside the end of a line. */
function posUnder(view: EditorView, at: { clientX: number, clientY: number }) {
  const pos = view.posAtCoords({ x: at.clientX, y: at.clientY }), rect = pos === null ? null : view.coordsAtPos(pos)
  return rect && Math.abs(at.clientX - rect.left) <= view.defaultCharacterWidth * 2 ? pos : null
}

const setLink = StateEffect.define<Definition | null>()
const link = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setLink)) return e.value ? Decoration.set(Decoration.mark({ class: 'cm-type-link' }).range(e.value.from, e.value.to)) : Decoration.none
    return tr.docChanged ? Decoration.none : value
  },
  provide: f => EditorView.decorations.from(f),
})

function definitionLinks(ask: Ask, goTo: GoTo): Extension {
  const links = ViewPlugin.define(view => {
    let mouse: MouseEvent | null = null, held = false, turn = 0
    const update = async () => {
      const now = ++turn, pos = held && mouse ? posUnder(view, mouse) : null, shown = view.state.field(link)
      let same = false
      if (pos !== null) shown.between(pos, pos, () => { same = true })
      if (same) return
      const found = pos === null ? null : await ask(view, 'definition', pos)
      if (now === turn && (found || view.state.field(link).size)) view.dispatch({ effects: setLink.of(found) })
    }
    const press = (e: MouseEvent | KeyboardEvent) => { if (modifier(e) !== held) { held = modifier(e); void update() } }
    const move = (e: MouseEvent) => { mouse = e; if (held && modifier(e)) void update(); else press(e) }
    const leave = () => { mouse = null; void update() }
    const blur = () => { held = false; void update() }
    view.contentDOM.addEventListener('mousemove', move)
    view.contentDOM.addEventListener('mouseleave', leave)
    window.addEventListener('keydown', press)
    window.addEventListener('keyup', press)
    window.addEventListener('blur', blur)
    return {
      destroy() {
        turn++
        view.contentDOM.removeEventListener('mousemove', move)
        view.contentDOM.removeEventListener('mouseleave', leave)
        window.removeEventListener('keydown', press)
        window.removeEventListener('keyup', press)
        window.removeEventListener('blur', blur)
      },
    }
  })
  const follow = EditorView.domEventHandlers({
    mousedown(e, view) {
      if (e.button !== 0 || !modifier(e)) return false
      const pos = posUnder(view, e)
      if (pos !== null) void ask(view, 'definition', pos).then(d => {
        if (!d) return
        view.dispatch({ effects: setLink.of(null) })
        goTo(view, d.target)
      })
      return true
    },
  })
  return [link, links, follow]
}

// ---- completion ----

/** TypeScript's kinds as the icons CodeMirror has. */
const ICONS: Record<string, string> = {
  'method': 'method', 'function': 'function', 'local function': 'function', 'const': 'constant', 'let': 'variable', 'var': 'variable', 'local var': 'variable', 'parameter': 'variable', 'alias': 'variable',
  'property': 'property', 'getter': 'property', 'interface': 'interface', 'type': 'type', 'class': 'class', 'enum': 'enum', 'keyword': 'keyword', 'module': 'namespace', 'string': 'enum',
}

function completion(ask: Ask, pageId: string): Extension {
  const option = (view: EditorView, c: Candidate): Completion => ({
    label: c.name, type: ICONS[c.kind] ?? 'text', boost: -c.rank,
    info: async () => {
      const d = await ask(view, 'candidate', view.state.selection.main.head, c.name)
      return d ? card(d) : null
    },
    ...(c.insert === undefined && !c.before ? {} : {
      apply: (view: EditorView, picked: Completion, from: number, to: number) =>
        view.dispatch({ ...insertCompletionText(view.state, c.insert ?? c.name, from - (c.before ?? 0), to), annotations: pickedCompletion.of(picked) }),
    }),
  })
  const symbols = async (ctx: CompletionContext): Promise<CompletionResult | null> => {
    if (!ctx.explicit && !/[\p{ID_Continue}$.'"`/<\s-]$/u.test(ctx.state.sliceDoc(Math.max(0, ctx.pos - 2), ctx.pos))) return null
    const view = ctx.view!, list = await ask(view, 'complete', ctx.pos, ctx.explicit)
    return list && { from: list.from, options: list.candidates.map(c => option(view, c)), validFor: /^[\p{ID_Continue}$-]*$/u }
  }
  /** `'myo:page/title` completes to the id of a page that can be imported. */
  const pages = async (ctx: CompletionContext): Promise<CompletionResult | null> => {
    const m = ctx.matchBefore(/['"]myo:page\/[^'"\n]*/)
    if (!m) return null
    const from = m.from + `'myo:page/`.length
    const hits = await pagesTitled(ctx.state.sliceDoc(from, ctx.pos).trim()).catch(() => [])
    return {
      from, filter: false,
      options: hits.filter(h => h.id !== pageId && h.kind === 'page' && (h.contentModel === 'tsx' || h.contentModel === 'markdown'))
        .map(h => ({ label: h.title || '未命名', detail: h.path?.at(-1), type: h.contentModel === 'tsx' ? 'function' : 'text', apply: h.id })),
    }
  }
  return [autocompletion({ override: [pages, symbols] }), Prec.high(keymap.of([{ key: 'Tab', run: acceptCompletion }]))]
}

// ---- parameters of the call being written ----

const setSignature = StateEffect.define<Tooltip | null>()
const signature = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setSignature)) return e.value
    return value && tr.docChanged ? { ...value, pos: tr.changes.mapPos(value.pos) } : value
  },
  provide: f => showTooltip.from(f),
})

function signatureCard(s: Signature) {
  const dom = card({ signature: s.label, text: s.text, tags: [] }), code = dom.querySelector('code')!, current = document.createElement('strong')
  current.textContent = s.label.slice(s.from, s.to)
  code.replaceChildren(s.label.slice(0, s.from), current, s.label.slice(s.to))
  return dom
}

function parameterHints(ask: Ask): Extension {
  const plugin = ViewPlugin.define(view => {
    /** Within a call, as far as is known: every edit and move of the cursor asks again. */
    let inCall = false
    const update = async (typed?: string) => {
      const pos = view.state.selection.main.head, doc = view.state.doc
      const found = await ask(view, 'signature', pos, typed)
      if (view.state.doc !== doc || view.state.selection.main.head !== pos) return
      inCall = !!found
      if (found || view.state.field(signature)) view.dispatch({ effects: setSignature.of(found && { pos, above: true, create: () => ({ dom: signatureCard(found) }) }) })
    }
    return {
      update(u: ViewUpdate) {
        if (!u.docChanged && !u.selectionSet) return
        const head = u.state.selection.main.head
        const typed = u.transactions.some(tr => tr.isUserEvent('input.type')) ? u.state.sliceDoc(Math.max(0, head - 1), head) : undefined
        if (typed === '(' || typed === ',') inCall = true
        if (inCall) void update(typed)
      },
      close() {
        inCall = false
        if (!view.state.field(signature)) return false
        view.dispatch({ effects: setSignature.of(null) })
        return true
      },
    }
  })
  return [signature, plugin, keymap.of([{ key: 'Escape', run: view => view.plugin(plugin)?.close() ?? false }])]
}
