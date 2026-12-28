import { useMemo, useState } from 'react'
import { CircleHelp } from 'lucide-react'
import type { ContentModel } from '@/shared/model'
import { SYNTAX } from '@/shared/syntax'
import { Markdown } from '../Markdown'
import { Button, Modal } from '../primitives'

// The references live in docs/syntax (also served to agents at /api/docs/syntax).
// `myo` fences there (any fence length) are live examples: shown as source and rendered side by side.
const EXAMPLE = /(`{3,})myo\n([\s\S]*?)\n\1(?!`)/g

export const HELP_TITLE: Record<ContentModel, string> = { markdown: '语法帮助', tsx: '组件帮助', css: '样式帮助', canvas: '白板帮助', slides: '幻灯片帮助' }

/** A button that opens the reference for pages of this content model. */
export function HelpButton({ model }: { model: ContentModel }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)} title={HELP_TITLE[model]} aria-label={HELP_TITLE[model]}><CircleHelp size={14} /></Button>
      <SyntaxHelp model={model} open={open} onClose={() => setOpen(false)} />
    </>
  )
}

export function SyntaxHelp({ model = 'markdown', open, onClose }: { model?: ContentModel, open: boolean, onClose: () => void }) {
  const parts = useMemo(() => {
    const doc = SYNTAX[model]
    const out: { md: string, example: boolean }[] = []
    let last = 0
    for (const m of doc.matchAll(EXAMPLE)) {
      out.push({ md: doc.slice(last, m.index), example: false })
      out.push({ md: m[2], example: true })
      last = m.index! + m[0].length
    }
    out.push({ md: doc.slice(last), example: false })
    return out.filter(p => p.md.trim())
  }, [model])
  return (
    <Modal open={open} onClose={onClose} title={HELP_TITLE[model]} wide>
      {/* relative: the scroller must contain absolute descendants (GFM's sr-only footnote heading), or they
          stretch the modal's backdrop and scrolling past the end moves the whole modal. */}
      <div className="relative max-h-[80dvh] overflow-y-auto scroll-thin px-5 sm:px-7 pt-2 pb-5">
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
