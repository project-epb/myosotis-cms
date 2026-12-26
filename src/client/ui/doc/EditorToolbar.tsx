import { useState, type RefObject } from 'react'
import {
  AtSign, Bold, ChevronDown, CircleHelp, Code, Heading, ImagePlus, Italic, LayoutGrid, Link, List, ListOrdered,
  ListTodo, Palette, Plus, Quote, SquareCode, Strikethrough,
} from 'lucide-react'
import type { MarkdownEditorHandle } from './MarkdownEditor'
import { Popover, cx } from '../primitives'
import { setBodySource, useBodySource } from '../../prefs'

const COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'red'] as const
const COLOR_NAME: Record<string, string> = { gray: '灰', brown: '棕', orange: '橙', yellow: '黄', green: '绿', teal: '青', blue: '蓝', purple: '紫', pink: '粉', red: '红' }

/** Blocks offered by the insert menu and as `/` commands. `select` is the placeholder left selected for typing over. */
export const BLOCKS: { slash: string, label: string, text: string, select?: string }[] = [
  { slash: 'code', label: '代码块', text: '```\n{sel}\n```', select: '代码' },
  { slash: 'table', label: '表格', text: '| 列 1 | 列 2 |\n| --- | --- |\n| 内容 | 内容 |', select: '列 1' },
  { slash: 'divider', label: '分割线', text: '---' },
  { slash: 'callout', label: '标注', text: ':::callout{icon="💡"}\n{sel}\n:::', select: '标注内容' },
  { slash: 'toggle', label: '折叠块', text: ':::toggle[标题]\n{sel}\n:::', select: '折叠的内容' },
  { slash: 'gallery', label: '图集', text: ':::gallery\n\n:::' },
  { slash: 'clear', label: '清除环绕', text: '::clear' },
  { slash: 'columns', label: '分栏', text: '::::columns\n:::column\n左栏\n:::\n\n:::column\n右栏\n:::\n::::', select: '左栏' },
  { slash: 'tabs', label: '选项卡', text: '::::tabs\n:::tab[标签一]\n内容一\n:::\n\n:::tab[标签二]\n内容二\n:::\n::::', select: '标签一' },
  { slash: 'bookmark', label: '书签', text: '::bookmark{url="https://"}', select: 'https://' },
  { slash: 'mermaid', label: '流程图', text: '```mermaid\nflowchart LR\n  A --> B\n```', select: 'A --> B' },
  { slash: 'math', label: '公式', text: '```math\n{sel}\n```', select: 'E = mc^2' },
]

export function EditorToolbar({ editor, onBlock, onMention, onImage, onView, onHelp }: {
  editor: RefObject<MarkdownEditorHandle | null>
  onBlock: (b: typeof BLOCKS[number]) => void
  onMention: () => void
  onImage: () => void
  onView: () => void
  onHelp: () => void
}) {
  const [menu, setMenu] = useState<null | 'heading' | 'color' | 'insert'>(null)
  const source = useBodySource()
  const ed = () => editor.current
  const close = () => setMenu(null)
  return (
    // Buttons keep focus off themselves (mousedown preventDefault) so the editor selection survives the click.
    <div className="flex items-center gap-0.5 sm:flex-wrap max-sm:overflow-x-auto scroll-thin -ml-1 py-0.5" onMouseDown={e => { if ((e.target as HTMLElement).closest('button')) e.preventDefault() }}>
      <Menu open={menu === 'heading'} onOpen={() => setMenu('heading')} onClose={close} icon={<Heading size={15} />} title="标题">
        {[1, 2, 3].map(n => <Item key={n} onClick={() => { ed()?.linePrefix('#'.repeat(n) + ' '); close() }}><span className={cx('font-serif font-semibold', n === 1 ? 'text-lg' : n === 2 ? 'text-base' : 'text-sm')}>{n} 级标题</span></Item>)}
        <Item onClick={() => { ed()?.linePrefix(''); close() }}>正文</Item>
      </Menu>
      <Tool title="粗体" onClick={() => ed()?.wrap('**', '**', '粗体')}><Bold size={15} /></Tool>
      <Tool title="斜体" onClick={() => ed()?.wrap('*', '*', '斜体')}><Italic size={15} /></Tool>
      <Tool title="删除线" onClick={() => ed()?.wrap('~~', '~~', '删除')}><Strikethrough size={15} /></Tool>
      <Tool title="行内代码" onClick={() => ed()?.wrap('`', '`', 'code')}><Code size={15} /></Tool>
      <Tool title="外部链接" onClick={() => ed()?.wrap('[', '](https://)', '链接文字')}><Link size={15} /></Tool>
      <Menu open={menu === 'color'} onOpen={() => setMenu('color')} onClose={close} icon={<Palette size={15} />} title="颜色" wide>
        <div className="px-1 pb-1 text-xs text-muted">文字颜色</div>
        <div className="grid grid-cols-5 gap-1 mb-2">
          {COLORS.map(c => <button key={c} onClick={() => { ed()?.wrap(':span[', `]{.c-${c}}`, '文字'); close() }} className={cx('prose-myo h-7 rounded hover:bg-sunken text-sm font-medium')}><span className={`c-${c}`}>{COLOR_NAME[c]}</span></button>)}
        </div>
        <div className="px-1 pb-1 text-xs text-muted">背景颜色</div>
        <div className="grid grid-cols-5 gap-1">
          {COLORS.map(c => <button key={c} onClick={() => { ed()?.wrap(':span[', `]{.bg-${c}}`, '文字'); close() }} className="prose-myo h-7 rounded hover:bg-sunken text-sm"><span className={`bg-${c}`}>{COLOR_NAME[c]}</span></button>)}
        </div>
      </Menu>
      <Sep />
      <Tool title="无序列表" onClick={() => ed()?.linePrefix('- ')}><List size={15} /></Tool>
      <Tool title="有序列表" onClick={() => ed()?.linePrefix('1. ')}><ListOrdered size={15} /></Tool>
      <Tool title="待办" onClick={() => ed()?.linePrefix('- [ ] ')}><ListTodo size={15} /></Tool>
      <Tool title="引用" onClick={() => ed()?.linePrefix('> ')}><Quote size={15} /></Tool>
      <Menu open={menu === 'insert'} onOpen={() => setMenu('insert')} onClose={close} icon={<><Plus size={15} /><span className="text-xs">插入</span></>} title="插入块">
        {BLOCKS.map(b => <Item key={b.label} onClick={() => { onBlock(b); close() }}>{b.label}</Item>)}
      </Menu>
      <Sep />
      <Tool title="页面链接（也可以输入 [[）" onClick={onMention}><AtSign size={15} /></Tool>
      <Tool title="图片 / 文件" onClick={onImage}><ImagePlus size={15} /></Tool>
      <Tool title="嵌入集合视图" onClick={onView}><LayoutGrid size={15} /></Tool>
      <Sep />
      <Tool title="纯源码" pressed={source} onClick={() => setBodySource(!source)}><SquareCode size={15} /></Tool>
      <Tool title="语法帮助" onClick={onHelp}><CircleHelp size={15} /></Tool>
    </div>
  )
}

function Tool({ title, pressed, onClick, children }: { title: string, /** Of a switch: whether it is on. */ pressed?: boolean, onClick: () => void, children: React.ReactNode }) {
  return <button type="button" title={title} aria-pressed={pressed} onClick={onClick} className={cx('shrink-0 inline-flex items-center justify-center gap-0.5 h-7 min-w-7 px-1 rounded hover:bg-sunken hover:text-ink', pressed ? 'bg-sunken text-accent' : 'text-ink-soft')}>{children}</button>
}
const Sep = () => <span className="shrink-0 w-px h-4 bg-line mx-1" />

function Menu({ open, onOpen, onClose, icon, title, wide, children }: { open: boolean, onOpen: () => void, onClose: () => void, icon: React.ReactNode, title: string, wide?: boolean, children: React.ReactNode }) {
  return (
    <div className="relative shrink-0">
      <Tool title={title} onClick={open ? onClose : onOpen}>{icon}<ChevronDown size={11} className="text-muted" /></Tool>
      <Popover open={open} onClose={onClose} className={cx('p-1', wide ? 'w-64 p-2' : 'w-36')}>{children}</Popover>
    </div>
  )
}
function Item({ onClick, children }: { onClick: () => void, children: React.ReactNode }) {
  return <button type="button" onClick={onClick} className="w-full text-left px-2.5 py-1.5 rounded hover:bg-sunken text-sm">{children}</button>
}
