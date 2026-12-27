import ts from 'typescript-6'
import CONTEXT from './declarations/context.ts?raw'
import QUERY from './declarations/query.ts?raw'
import { ImportedPages, pageIdOf, pageImports, type ReadPage } from './pages'
import { unescapeText } from './text'

// Types for one component's source: a TypeScript language service over a table of files, which are the source itself, the
// types of React and the browser, the `myo:*` modules and the pages imported. Knows nothing of the editor showing them.

/** Where a definition is: `page` is null in the source itself. */
export interface Target { page: string | null, from: number, to: number }
export interface Definition { from: number, to: number, target: Target }
/** A symbol's type and what is written about it. */
export interface Description { signature: string, text: string, tags: { name: string, text: string }[] }
export interface Hover extends Description { from: number, to: number, target: Target | null }
export interface Problem { from: number, to: number, message: string, /** The source cannot be parsed there, which may put other problems anywhere. */ syntax?: true }
export interface Candidate {
  name: string, kind: string
  /** As TypeScript ranks it, lower first. */
  rank: number
  /** What to insert, when not the name. */
  insert?: string
  /** How many characters before the list's `from` it replaces too (the dot, for `?.name`). */
  before?: number
}
export interface Signature { label: string, /** The parameter being written, within `label`. */ from: number, to: number, text: string }

const SOURCE = '/component.tsx', EXTRAS = '/extras.d.ts', UNREAD = '/unread.d.ts', LIB = '/lib/'
const REACT = '/node_modules/@types/react/', DOM = '/node_modules/@types/react-dom/'
/** What the runtime lets components import (BUILTIN in src/components/runtime.tsx). */
const MODULES: Record<string, string> = {
  'react': REACT + 'index.d.ts',
  'react/jsx-runtime': REACT + 'jsx-runtime.d.ts',
  'react/jsx-dev-runtime': REACT + 'jsx-runtime.d.ts',
  'react-dom': DOM + 'index.d.ts',
  'react-dom/client': DOM + 'client.d.ts',
  'myo:context': '/myo/context.ts',
  'myo:query': '/myo/query.ts',
}
/** Modules from other sites are `any`. CSS variables may go in `style`. */
const EXTRAS_SOURCE = `declare module 'https://*'
declare module 'http://*'
`
const STYLE = '/style.ts'
const STYLE_SOURCE = `import 'react'
declare module 'react' { interface CSSProperties { [variable: \`--\${string}\`]: string | number | undefined } }
`

const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  moduleDetection: ts.ModuleDetectionKind.Force, jsx: ts.JsxEmit.ReactJSX,
  lib: ['lib.esnext.d.ts', 'lib.dom.d.ts'], types: [],
  strict: true, noEmit: true, skipLibCheck: true,
}

/**
 * Complaints that something is `any` by default, dropped here. Not by turning noImplicitAny off: that makes `const a = []`
 * a `never[]`, and every push() to it an error.
 */
const IMPLICIT_ANY = new Set([2683, 7005, 7006, 7008, 7009, 7010, 7011, 7013, 7015, 7016, 7017, 7018, 7019, 7020, 7022, 7023, 7024, 7025, 7031, 7032, 7033, 7034, 7051, 7052, 7053, 7057])

/** A module that is `any` as a whole has no types to name (`useRef<Chart>()`), which hurts nothing: types do not run. */
const isUntyped = (d: ts.Diagnostic) => d.code === 2709 || d.code === 2694 && /"(https?:|myo:page)\//.test(ts.flattenDiagnosticMessageText(d.messageText, ''))

/** Without the braces and `@link` of a link. */
const parts = (list: ts.SymbolDisplayPart[] | undefined) => unescapeText(ts.displayPartsToString(list?.filter(p => p.kind !== 'link')))
const describe = (d: { displayParts?: ts.SymbolDisplayPart[], documentation?: ts.SymbolDisplayPart[], tags?: ts.JSDocTagInfo[] }): Description =>
  ({ signature: parts(d.displayParts), text: parts(d.documentation), tags: (d.tags ?? []).map(t => ({ name: t.name, text: parts(t.text) })) })

export interface EnvironmentOptions {
  /** Declaration files by path: `/lib/lib.*.d.ts`, and `/node_modules/…` for React's. */
  libraries: Map<string, string>
  /** TypeScript's messages in the reader's language, by its own keys. */
  messages?: Record<string, string>
  /** The component's page. */
  pageId: string
  read: ReadPage
  /** What to say of an import past MAX_PAGES. */
  tooManyPages?: string
  /** What imported pages declare has changed: earlier answers may no longer hold. */
  onChange?: () => void
}

export class TypeEnvironment {
  private source = ''
  private version = 0
  /** Moves with every change to the imported pages. Part of their importers' versions, so that imports are resolved again. */
  private epoch = 0
  private snapshots = new Map<string, ts.IScriptSnapshot>()
  private pageId!: string
  private pages!: ImportedPages
  private service: ts.LanguageService
  private host: ts.LanguageServiceHost

  constructor(private options: EnvironmentOptions) {
    this.open(options.pageId)
    this.host = {
      getCompilationSettings: () => OPTIONS,
      getScriptFileNames: () => [SOURCE, EXTRAS, STYLE, UNREAD],
      getProjectVersion: () => `${this.version}.${this.epoch}`,
      getScriptVersion: f => f === SOURCE ? `${this.version}.${this.epoch}` : f === UNREAD ? this.file(f)! : this.isFixed(f) ? '0' : String(this.epoch),
      getScriptSnapshot: f => this.snapshot(f),
      getCurrentDirectory: () => '/',
      getDefaultLibFileName: () => LIB + 'lib.esnext.d.ts',
      useCaseSensitiveFileNames: () => true,
      fileExists: f => this.file(f) !== undefined,
      readFile: f => this.file(f),
      resolveModuleNameLiterals: (names, from) => names.map(n => ({ resolvedModule: this.resolve(n.text, from) })),
      getLocalizedDiagnosticMessages: () => options.messages,
    }
    this.service = ts.createLanguageService(this.host)
  }

  /** Starts over with another component's page. What was parsed of the libraries is kept: that is most of the time and memory. */
  open(pageId: string) {
    this.pageId = pageId
    this.pages = new ImportedPages(pageId, this.options.read, () => { this.epoch++; this.options.onChange?.() }, this.options.tooManyPages)
    this.source = ''
    this.version++
    this.epoch++
  }

  /** Once everything the source leads to has been read. */
  settled() { return this.pages.settled() }

  /** The component's source as it is now. Positions in every question and answer are in it. */
  update(source: string) {
    if (source === this.source) return
    this.source = source
    this.version++
    this.pages.follow(source)
  }

  /** Pages were edited or approved (null: any may have been). */
  refresh(ids: string[] | null) { this.pages.refresh(ids, this.source) }

  private isFixed = (path: string) => path !== SOURCE && path !== UNREAD && !path.startsWith('/pages/')

  private file(path: string): string | undefined {
    switch (path) {
      case SOURCE: return this.source
      case EXTRAS: return EXTRAS_SOURCE
      case STYLE: return STYLE_SOURCE
      case '/myo/context.ts': return CONTEXT
      case '/myo/query.ts': return QUERY
      // Not read yet, or not readable: `any`, so that only the import itself can be wrong.
      case UNREAD: return this.unread().map(id => `declare module 'myo:page/${id}'\n`).join('')
    }
    const page = this.pageOf(path), answer = page && this.pages.get(page)
    if (answer) return 'source' in answer ? answer.source : undefined
    return this.options.libraries.get(path)
  }

  private unread() { return this.pages.ids().filter(id => { const a = this.pages.get(id); return !a || 'problem' in a }) }

  /** Fixed files keep one snapshot, so that they are parsed once. */
  private snapshot(path: string) {
    let snapshot = this.snapshots.get(path)
    if (snapshot) return snapshot
    const text = this.file(path)
    if (text === undefined) return
    snapshot = ts.ScriptSnapshot.fromString(text)
    if (this.isFixed(path)) this.snapshots.set(path, snapshot)
    return snapshot
  }

  private pageOf = (path: string) => /^\/pages\/(\w+)\.(?:d\.ts|tsx)$/.exec(path)?.[1]

  private resolve(name: string, from: string): ts.ResolvedModuleFull | undefined {
    if (from.startsWith('/node_modules/')) return ts.resolveModuleName(name, from, OPTIONS, this.host).resolvedModule
    const id = pageIdOf(name), answer = id && this.pages.get(id)
    const path = id === this.pageId ? SOURCE
      : answer && 'source' in answer ? `/pages/${id}${answer.declaration ? '.d.ts' : '.tsx'}`
        : Object.hasOwn(MODULES, name) ? MODULES[name] : undefined
    return path ? { resolvedFileName: path, extension: /(\.d)?\.tsx?$/.exec(path)![0] } : undefined
  }

  problems(): Problem[] {
    const failed = pageImports(this.source).flatMap(({ id, from, to }) => {
      const answer = this.pages.get(id)
      return answer && 'problem' in answer ? [{ from, to, message: answer.problem }] : []
    })
    const found = (list: ts.Diagnostic[]) => list.flatMap(d =>
      d.start === undefined || IMPLICIT_ANY.has(d.code) || isUntyped(d) ? []
        : [{ from: d.start, to: d.start + (d.length ?? 0), message: unescapeText(ts.flattenDiagnosticMessageText(d.messageText, '\n')) }])
    const syntax = found(this.service.getSyntacticDiagnostics(SOURCE)).map(p => ({ ...p, syntax: true as const }))
    return [...failed, ...syntax, ...found(this.service.getSemanticDiagnostics(SOURCE))]
  }

  /** What may be written at `pos`. `asked`: the writer wants the list, rather than having typed something. */
  complete(pos: number, asked: boolean): { from: number, candidates: Candidate[] } | null {
    const list = this.service.getCompletionsAtPosition(SOURCE, pos, { includeCompletionsWithInsertText: true })
    if (!list) return null
    const word = /[\p{ID_Continue}$]*$/u.exec(this.source.slice(0, pos))![0]
    const from = list.optionalReplacementSpan?.start ?? pos - word.length
    // With no word begun, a list of everything in scope would only be in the way, unless a tag has been opened.
    // `isGlobalCompletion` is not that: it is false among a call's arguments.
    if (!asked && from === pos && this.source[pos - 1] !== '<' && list.entries.some(e => e.name === 'globalThis')) return null
    return {
      from,
      candidates: list.entries.map(e => ({
        name: e.name, kind: e.kind, rank: parseInt(e.sortText.replace(/^\D+/, '')) || 0,
        ...(e.insertText !== undefined && e.insertText !== e.name ? { insert: e.insertText } : {}),
        ...(e.replacementSpan && e.replacementSpan.start < from ? { before: from - e.replacementSpan.start } : {}),
      })),
    }
  }

  /** More about one of complete()'s candidates. */
  candidate(pos: number, name: string): Description | null {
    const d = this.service.getCompletionEntryDetails(SOURCE, pos, name, undefined, undefined, undefined, undefined)
    return d ? describe(d) : null
  }

  hover(pos: number): Hover | null {
    const info = this.service.getQuickInfoAtPosition(SOURCE, pos)
    if (!info) return null
    return { from: info.textSpan.start, to: ts.textSpanEnd(info.textSpan), ...describe(info), target: this.definition(pos)?.target ?? null }
  }

  /** Where the symbol at `pos` is defined, unless that is right here or in what does not belong to any page. */
  definition(pos: number): Definition | null {
    const found = this.service.getDefinitionAndBoundSpan(SOURCE, pos)
    if (!found) return null
    const from = found.textSpan.start, to = ts.textSpanEnd(found.textSpan)
    for (const d of found.definitions ?? []) {
      const page = d.fileName === SOURCE ? null : this.pageOf(d.fileName)
      if (page === undefined) continue
      const target = { page, from: d.textSpan.start, to: ts.textSpanEnd(d.textSpan) }
      if (page !== null || target.from >= to || target.to <= from) return { from, to, target }
    }
    return null
  }

  /** The call being written at `pos`. `typed` is the character just typed, for a call not shown yet. */
  signature(pos: number, typed?: string): Signature | null {
    const triggerReason: ts.SignatureHelpTriggerReason = typed === '(' || typed === ',' ? { kind: 'characterTyped', triggerCharacter: typed } : { kind: 'retrigger' }
    const help = this.service.getSignatureHelpItems(SOURCE, pos, { triggerReason })
    const item = help?.items[help.selectedItemIndex]
    if (!item) return null
    let label = parts(item.prefixDisplayParts), from = 0, to = 0, text = ''
    const at = Math.min(help.argumentIndex, item.parameters.length - 1)
    item.parameters.forEach((p, i) => {
      if (i) label += parts(item.separatorDisplayParts)
      const start = label.length
      label += parts(p.displayParts)
      if (i === at) { from = start; to = label.length; text = parts(p.documentation) }
    })
    return { label: label + parts(item.suffixDisplayParts), from, to, text }
  }
}
