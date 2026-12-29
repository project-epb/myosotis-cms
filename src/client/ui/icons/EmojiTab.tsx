import { createContext, useContext, useState, type KeyboardEvent } from 'react'
import { EmojiPicker, type EmojiPickerListComponents, type SkinTone } from 'frimousse'
import { iconProblem } from '@/shared/model'
import { Button, Spinner, cx, useMediaQuery } from '../primitives'
import { EmojiIcon } from './EmojiIcon'

const COLUMNS = 8
const RECENT_KEY = 'recent-emoji', TONE_KEY = 'emoji-skin-tone'
const readRecent = (): string[] => JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')

const TONES: Record<SkinTone, string> = { 'none': '默认', 'light': '较浅', 'medium-light': '中等偏浅', 'medium': '中等', 'medium-dark': '中等偏深', 'dark': '较深' }

/** One emoji, as opposed to a letter, which an icon may be as well. */
const isEmoji = (v: string) => /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u.test(v) && !iconProblem(v)

const CELL = 'h-10 flex-1 min-w-0 rounded-md flex items-center justify-center'
const CHOSEN = 'ring-2 ring-inset ring-accent'

const Current = createContext<string | null>(null)
const components: Partial<EmojiPickerListComponents> = {
  CategoryHeader: ({ category, ...props }) => <div {...props} className="bg-surface px-1 py-1.5 text-xs text-muted">{category.label}</div>,
  Row: ({ children, ...props }) => <div {...props}>{children}</div>,
  Emoji: ({ emoji, ...props }) => {
    const chosen = useContext(Current) === emoji.emoji
    return <button type="button" {...props} title={emoji.label} aria-current={chosen || undefined} className={cx(CELL, emoji.isActive && 'bg-sunken', chosen && CHOSEN)}><EmojiIcon emoji={emoji.emoji} size={26} /></button>
  },
}

export default function EmojiTab({ value, onPick }: { value: string | null, onPick: (emoji: string) => void }) {
  const [search, setSearch] = useState('')
  const [recent] = useState(readRecent)
  const [tone, setTone] = useState(() => (localStorage.getItem(TONE_KEY) ?? 'none') as SkinTone)
  // A phone's keyboard would cover the emoji.
  const coarse = useMediaQuery('(pointer: coarse)')
  const pasted = search.trim()
  const pick = (emoji: string) => {
    localStorage.setItem(RECENT_KEY, JSON.stringify([emoji, ...readRecent().filter(e => e !== emoji)].slice(0, COLUMNS)))
    onPick(emoji)
  }
  const keys = (e: KeyboardEvent) => {
    // frimousse listens on the document and would take the Enter that ends a word in an input method.
    if (e.nativeEvent.isComposing || e.keyCode === 229) e.stopPropagation()
    else if (e.key === 'Enter' && isEmoji(pasted)) { e.preventDefault(); pick(pasted) }
  }
  return (
    <Current value={value}>
      <EmojiPicker.Root locale="zh" emojibaseUrl="/myo-emoji" columns={COLUMNS} skinTone={tone} onEmojiSelect={e => pick(e.emoji)} className="flex-1 min-h-0 flex flex-col gap-2">
        <div className="flex gap-1.5">
          <EmojiPicker.Search autoFocus={!coarse} value={search} onChange={e => setSearch(e.target.value)} onKeyDown={keys} aria-label="搜索 emoji" placeholder="搜索，或粘贴一个 emoji"
            className="flex-1 min-w-0 h-8 rounded-md bg-sunken px-2.5 text-sm outline-none" />
          <EmojiPicker.SkinTone>
            {({ skinToneVariations }) => (
              <select aria-label="肤色" title="肤色" value={tone} onChange={e => { setTone(e.target.value as SkinTone); localStorage.setItem(TONE_KEY, e.target.value) }}
                className="h-8 rounded-md bg-sunken px-1.5 text-sm outline-none focus-visible:ring-2 ring-accent">
                {skinToneVariations.map(v => <option key={v.skinTone} value={v.skinTone} aria-label={TONES[v.skinTone]}>{v.emoji}</option>)}
              </select>
            )}
          </EmojiPicker.SkinTone>
        </div>
        {!search && recent.length > 0 && (
          <div role="group" aria-label="最近用过">
            <div className="px-1 pb-1 text-xs text-muted">最近用过</div>
            <div className="grid grid-cols-8">
              {recent.map(e => <button key={e} type="button" onClick={() => pick(e)} className={cx(CELL, 'hover:bg-sunken', e === value && CHOSEN)}><EmojiIcon emoji={e} size={26} /></button>)}
            </div>
          </div>
        )}
        <EmojiPicker.Viewport className="flex-1 min-h-0" style={{ scrollbarGutter: 'auto' }}>
          <EmojiPicker.Loading className="absolute inset-0 flex items-center justify-center"><Spinner /></EmojiPicker.Loading>
          <EmojiPicker.Empty className="absolute inset-0 flex items-center justify-center text-sm text-muted">
            {isEmoji(pasted) ? <Button variant="outline" onClick={() => pick(pasted)}>使用 <EmojiIcon emoji={pasted} size={16} /></Button> : '没有找到这样的 emoji'}
          </EmojiPicker.Empty>
          <EmojiPicker.List components={components} aria-label="Emoji" />
        </EmojiPicker.Viewport>
      </EmojiPicker.Root>
    </Current>
  )
}
