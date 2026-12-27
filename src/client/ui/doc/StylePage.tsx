import { useEffect, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import type { PageRoom } from '../../room'
import { useInstance } from '../../instance'
import { useCurrentWorkspace } from '../../store'
import type { Draft } from '../PageRoute'
import { Button } from '../primitives'
import { Source } from './ComponentPage'
import { HelpButton } from './SyntaxHelp'

/** A style page: its CSS source, how to include it, and the first syntax error (spec: 2026-12-24-css-pages). */
export function StyleWorkbench({ draft, room }: { draft: Draft, room: PageRoom | null }) {
  const data = draft.data!
  const id = data.page.id
  const source = room?.ready ? room.value : data.slots.main ?? ''
  const { css: enabled } = useInstance()
  const global = useCurrentWorkspace()?.cssPageId === id
  const [problem, setProblem] = useState<{ error: string, line: number } | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      void import('@/shared/css').then(({ compileCss }) => {
        const r = compileCss(source, { page: id })
        if (live) setProblem('error' in r ? r : null)
      })
    }, 400)
    return () => { live = false; clearTimeout(timer) }
  }, [source, id])
  const copy = async () => {
    await navigator.clipboard.writeText(`::include{#${id}}`)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <Button size="sm" variant="outline" onClick={() => void copy()}>{copied ? <Check size={14} /> : <Copy size={14} />} 复制引入写法</Button>
        <span className="text-muted">{!enabled ? '此实例关闭了样式页，写了也不会生效' : global ? '这是工作区的全局 CSS，保存后全站生效' : '只作用于引入它的正文'}</span>
        <HelpButton model="css" />
      </div>
      {problem && <p role="alert" className="text-[13px] text-danger">第 {problem.line} 行：{problem.error}。改好之前，整份样式都不会加载。</p>}
      {room?.ready ? <Source room={room} pageId={id} language="css" /> : <pre className="min-h-[24rem] bg-sunken rounded-lg p-3 text-[13px] font-mono whitespace-pre-wrap">{source}</pre>}
    </div>
  )
}
