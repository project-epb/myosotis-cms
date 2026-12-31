/** The `[ ]` and `[x]` of a to-do as a box to click, wherever the cursor is. */
import { syntaxTree } from '@codemirror/language'
import { Prec, RangeSetBuilder, type Extension } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, type DecorationSet, type ViewUpdate } from '@codemirror/view'

/** The brackets and the space after them. */
const LENGTH = 4

class TaskBox extends WidgetType {
  constructor(readonly checked: boolean, readonly step: () => void) { super() }
  eq(other: TaskBox) { return other.checked === this.checked }
  toDOM(view: EditorView) {
    const el = document.createElement('span'), box = el.appendChild(document.createElement('span'))
    el.className = 'cm-task'
    box.className = 'task-box'
    box.setAttribute('role', 'checkbox')
    this.show(box)
    // On the way down and kept from the editor: a click leaves the cursor where it is.
    box.addEventListener('mousedown', e => {
      e.preventDefault()
      if (e.button !== 0 || view.state.readOnly) return
      const at = view.posAtDOM(el) + 1
      this.step()
      view.dispatch({ changes: { from: at, to: at + 1, insert: view.state.sliceDoc(at, at + 1) === ' ' ? 'x' : ' ' }, userEvent: 'input.toggle' })
      this.step()
    })
    return el
  }
  updateDOM(el: HTMLElement) { this.show(el.firstElementChild!); return true }
  private show(box: Element) { box.setAttribute('aria-checked', `${this.checked}`) }
  ignoreEvent(e: Event) { return !!(e.target as Element).closest?.('.task-box') }
}

function boxes(view: EditorView, step: () => void) {
  const set = new RangeSetBuilder<Decoration>(), { state } = view
  let last = -1
  for (const { from, to } of view.visibleRanges) syntaxTree(state).iterate({
    from, to,
    enter: node => {
      // A tab after them is left to be text.
      if (node.name !== 'TaskMarker' || node.from <= last || state.sliceDoc(node.to, node.to + 1) !== ' ') return
      last = node.from
      set.add(node.from, node.from + LENGTH, Decoration.replace({ widget: new TaskBox(state.sliceDoc(node.from + 1, node.from + 2) !== ' ', step) }))
    },
  })
  return set.finish()
}

/** `step` closes a step of undo. */
export function taskBoxes(step: () => void): Extension {
  const plugin = ViewPlugin.fromClass(class {
    decorations: DecorationSet
    constructor(view: EditorView) { this.decorations = boxes(view, step) }
    update(u: ViewUpdate) { if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = boxes(u.view, step) }
  }, { decorations: v => v.decorations, provide: p => EditorView.atomicRanges.of(view => view.plugin(p)?.decorations ?? Decoration.none) })
  /** Backspace right after a box takes its `]` with the space, Delete right before one its `[`: what is left is text again. */
  const erase = (back: boolean) => (view: EditorView) => {
    const { ranges, main: { empty, head } } = view.state.selection
    if (ranges.length > 1 || !empty || view.state.readOnly) return false
    let beside = false
    view.plugin(plugin)?.decorations.between(head, head, (from, to) => { beside ||= (back ? to : from) === head })
    if (!beside) return false
    step()
    view.dispatch({ changes: back ? { from: head - 2, to: head } : { from: head, to: head + 1 }, userEvent: back ? 'delete.backward' : 'delete.forward', scrollIntoView: true })
    return true
  }
  // Before the keys of the markdown language, whose Backspace takes the whole mark of a list item.
  return [plugin, Prec.highest(keymap.of([
    { key: 'Backspace', run: erase(true), shift: erase(true) }, { mac: 'Ctrl-h', run: erase(true) },
    { key: 'Delete', run: erase(false) }, { mac: 'Ctrl-d', run: erase(false) },
  ]))]
}
