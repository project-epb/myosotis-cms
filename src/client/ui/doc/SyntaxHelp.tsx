import { useMemo } from 'react'
import doc from '../../../../docs/markdown-syntax.md?raw'
import { Markdown } from '../Markdown'
import { Modal } from '../primitives'

// The reference lives in docs/markdown-syntax.md (also served to agents at /api/docs/syntax).
// `sili` fences there (any fence length) are live examples: shown as source and rendered side by side.
const EXAMPLE = /(`{3,})sili\n([\s\S]*?)\n\1(?!`)/g

export function SyntaxHelp({ open, onClose }: { open: boolean, onClose: () => void }) {
  const parts = useMemo(() => {
    const out: { md: string, example: boolean }[] = []
    let last = 0
    for (const m of doc.matchAll(EXAMPLE)) {
      out.push({ md: doc.slice(last, m.index), example: false })
      out.push({ md: m[2], example: true })
      last = m.index! + m[0].length
    }
    out.push({ md: doc.slice(last), example: false })
    return out.filter(p => p.md.trim())
  }, [])
  return (
    <Modal open={open} onClose={onClose} title="语法帮助" wide>
      <div className="max-h-[80dvh] overflow-y-auto scroll-thin px-5 sm:px-7 pt-2 pb-5">
        {parts.map((p, i) => p.example
          ? (
            <div key={i} className="grid sm:grid-cols-2 gap-3 my-4 rounded-lg border border-line overflow-hidden">
              <pre className="m-0 p-3 bg-sunken text-[12.5px] leading-relaxed whitespace-pre-wrap font-mono text-ink-soft">{p.md}</pre>
              <div className="p-3 [&_.prose]:text-[0.95rem]"><Markdown md={p.md} /></div>
            </div>
          )
          : <Markdown key={i} md={p.md} className="[&_table]:text-[0.85rem]" />)}
      </div>
    </Modal>
  )
}
