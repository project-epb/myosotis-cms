import type { ReactNode } from 'react'
import { CopyButton } from '../ShareLinkCard'
import { CMS_DOCS } from './tokens'

const link = 'text-accent hover:underline'
const ENDPOINTS: { name: string, path: string, note: ReactNode }[] = [
  { name: 'MCP', path: '/mcp', note: '给 Claude、Codex 等 AI 客户端；支持授权登录的客户端不用 Token。' },
  { name: 'API', path: '/api/v1', note: <>给脚本，要带 Token。后面接操作名，见<a href="/api/v1/docs" target="_blank" className={link}>全部操作</a>。</> },
  { name: '网站读取内容', path: '/api/cms', note: <>给网站，只读；不带 Token 只能读到已发布的页面。后面接具体路径，见<a href={CMS_DOCS} target="_blank" rel="noopener" className={link}>接口说明</a>。</> },
]

/** Where AI clients, scripts and websites connect, with a token or without. */
export function Endpoints() {
  return (
    <ul className="divide-y divide-line border-y border-line">
      {ENDPOINTS.map(e => (
        <li key={e.path} className="flex items-center gap-3 py-2 text-sm">
          <div className="min-w-0 flex-1 sm:grid sm:grid-cols-[6rem_1fr] sm:gap-x-3 sm:items-baseline">
            <div>{e.name}</div>
            <div>
              <code className="font-mono text-xs break-all">{location.origin}{e.path}</code>
              <p className="text-xs text-muted mt-0.5">{e.note}</p>
            </div>
          </div>
          <CopyButton variant="ghost" text={location.origin + e.path} />
        </li>
      ))}
    </ul>
  )
}
