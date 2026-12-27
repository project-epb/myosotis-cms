import messages from 'typescript-6/lib/zh-cn/diagnosticMessages.generated.json'
import { TypeEnvironment } from '../component-types/environment'
import { markdownDeclaration } from '../component-types/markdown'
import type { PageAnswer } from '../component-types/pages'
import type { FromWorker, ToWorker } from './component-types'

// Runs the type environment of one open editor (client/component-types.ts), with everything it needs built in: nothing
// comes from another site.

const files = import.meta.glob([
  '/node_modules/typescript-6/lib/lib.{es,dom,decorators}*.d.ts',
  '!/node_modules/typescript-6/lib/*.full.d.ts',
  '/node_modules/@types/react/{index,global,jsx-runtime}.d.ts',
  '/node_modules/@types/react-dom/{index,client}.d.ts',
  '/node_modules/csstype/index.d.ts',
], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const libraries = new Map(Object.entries(files).map(([path, text]) => [path.replace('/node_modules/typescript-6/', '/'), text]))

const post = (m: FromWorker) => postMessage(m)

/** Reads a page as the component runtime does (fetchPage in src/components/runtime.tsx), for the same reader. */
async function read(id: string): Promise<PageAnswer> {
  const res = await fetch(`/api/code/${id}`).catch(() => null)
  // Neither says anything of the page.
  if (!res || res.status >= 500 || res.status === 429) return null
  const data = await res.json().catch(() => null) as { model: 'tsx', source: string } | { model: 'markdown', title: string, html: string } | { error?: string } | null
  if (!data) return null
  if ('model' in data) return data.model === 'tsx' ? { source: data.source, declaration: false } : { source: markdownDeclaration(data.title, data.html), declaration: true }
  return { problem: `不能导入这个页面：${res.status === 404 ? '它不存在，或者你没有权限查看' : data.error ?? `读取失败（${res.status}）`}` }
}

let environment: TypeEnvironment
onmessage = ({ data: m }: MessageEvent<ToWorker>) => {
  const onChange = () => post({ type: 'changed' })
  if (m.type === 'open') {
    environment = new TypeEnvironment({ libraries, messages, pageId: m.pageId, read, onChange })
    // Loaded again after a failure, the editor has been told that there are no problems.
    onChange()
  }
  else if (m.type === 'refresh') environment.refresh(m.ids)
  else {
    let answer: unknown = null
    try {
      environment.update(m.source)
      answer = (environment[m.question] as (...args: unknown[]) => unknown)(...m.args)
    } catch (e) {
      // TypeScript may trip over half-written code; the next question is asked afresh.
      console.error('[myo] type hints:', e)
    }
    post({ type: 'answer', id: m.id, answer })
  }
}
