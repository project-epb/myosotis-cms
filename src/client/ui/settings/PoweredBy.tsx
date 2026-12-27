import { BUILD, BUILD_TIME } from '@/shared/build'
import { DEFAULT_ICON } from '@/shared/favicon'
import { formatTime } from '../primitives'

const REPO = 'https://github.com/project-epb/myosotis-cms'

// Keeping this section on the settings pages is a licence term (ATTRIBUTION.md); removing it requires a commercial licence.
export function PoweredBy() {
  return (
    <footer className="text-[13px] text-muted space-y-1.5">
      <div className="flex items-center gap-2 text-ink">
        <img src={DEFAULT_ICON} alt="" className="size-5 rounded" />
        <a href={REPO} target="_blank" rel="noopener" className="font-medium hover:underline">Powered by Myosotis</a>
        <span className="text-muted">· © dragon-fish 及 Myosotis 贡献者</span>
      </div>
      <p className="tabular-nums">
        版本 {BUILD === 'dev' ? '开发中' : <>{formatTime(BUILD_TIME)} · <a href={`${REPO}/commit/${BUILD}`} target="_blank" rel="noopener" className="font-mono text-accent hover:underline">{BUILD.slice(0, 7)}</a></>}
      </p>
      <p>A self-hosted, Notion-like knowledge base that doubles as your website and headless CMS.<br />AI-native · Markdown-first · Fully versioned</p>
      <p>
        开源于 <a href={REPO} target="_blank" rel="noopener" className="text-accent hover:underline">GitHub</a>，AGPL-3.0 许可，欢迎 star、反馈与 PR。最初为一部小说的设定集而写。
      </p>
    </footer>
  )
}
