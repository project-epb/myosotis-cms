import ts from 'typescript-6'
import { MAX_PAGES } from '../shared/model'

/** An imported page as the type environment sees it. */
export type PageFile = { source: string, /** Declarations only: a Markdown page. */ declaration: boolean }
/** What reading a page came to; null when there was no answer (the network), which says nothing about the page. */
export type PageAnswer = PageFile | { problem: string } | null
export type ReadPage = (id: string) => Promise<PageAnswer>

const PAGE = /^myo:page\/([0-9A-HJKMNP-TV-Z]{26})$/
export const pageIdOf = (specifier: string) => PAGE.exec(specifier)?.[1]

/**
 * Every `myo:page/<id>` a source imports, with where its path is written, quotes included. From the parsed source, not
 * ts.preProcessFile(): that one also finds imports in the text between tags.
 */
export function pageImports(source: string) {
  const found: { id: string, from: number, to: number }[] = []
  const file = ts.createSourceFile('/imports.tsx', source, ts.ScriptTarget.ESNext)
  const visit = (node: ts.Node) => {
    const path = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier
      : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0] : undefined
    const id = path && ts.isStringLiteralLike(path) && pageIdOf(path.text)
    if (id) found.push({ id, from: path.getStart(file), to: path.end })
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

interface Entry { answer: PageAnswer, /** Reads started: only the newest counts. */ turn: number }

/** The pages a component imports, and those they import in turn, each read once. */
export class ImportedPages {
  private entries = new Map<string, Entry>()
  private loading = new Set<Promise<void>>()

  /** `self` is the component being edited: its source is at hand and not read. `changed` is told when what is known differs. */
  constructor(private self: string, private read: ReadPage, private changed: () => void,
    private tooMany = `一个组件最多导入 ${MAX_PAGES} 个不同的页面，被导入的页面再导入的也算`) {}

  get(id: string): PageAnswer { return this.entries.get(id)?.answer ?? null }

  ids() { return [...this.entries.keys()] }

  async settled() { while (this.loading.size) await Promise.all(this.loading) }

  /** Starts reading what `source` imports and is not known. */
  follow(source: string) {
    for (const { id } of pageImports(source)) {
      if (id === this.self || this.entries.has(id)) continue
      if (this.entries.size >= MAX_PAGES) {
        // The runtime refuses the component too (Loader.page in src/components/runtime.tsx).
        this.entries.set(id, { answer: { problem: this.tooMany }, turn: 0 })
        continue
      }
      this.entries.set(id, { answer: null, turn: 0 })
      this.start(id)
    }
  }

  /** Pages changed (null: any may have). `source` is the component's own: what it does not lead to any more is forgotten. */
  refresh(ids: string[] | null, source: string) {
    const used = this.reachable(source)
    for (const id of [...this.entries.keys()]) {
      if (!used.has(id)) this.entries.delete(id)
      else if (!ids || ids.includes(id)) this.start(id)
    }
  }

  private reachable(source: string, seen = new Set<string>()) {
    for (const { id } of pageImports(source)) {
      const entry = this.entries.get(id)
      if (!entry || seen.has(id)) continue
      seen.add(id)
      if (entry.answer && 'source' in entry.answer) this.reachable(entry.answer.source, seen)
    }
    return seen
  }

  private start(id: string) {
    const load = this.load(id).finally(() => this.loading.delete(load))
    this.loading.add(load)
  }

  private async load(id: string) {
    const entry = this.entries.get(id)!, turn = ++entry.turn
    const answer = await this.read(id)
    if (this.entries.get(id) !== entry || entry.turn !== turn) return
    // With no answer, what was known of it stands.
    if (!answer || JSON.stringify(answer) === JSON.stringify(entry.answer)) return
    entry.answer = answer
    if ('source' in answer) this.follow(answer.source)
    this.changed()
  }
}
