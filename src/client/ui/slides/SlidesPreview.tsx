import type { ReactNode } from 'react'
import { EyeOff, MonitorPlay, Presentation } from 'lucide-react'
import { useSearchParams } from 'react-router'
import type { PageProperties } from '@/shared/page-properties'
import { LAYOUTS, type ComposedSlide } from '@/shared/slide-render'
import { isHidden, slideAt } from '@/shared/slides'
import { Button } from '../primitives'
import { DeckStyles, SlideFrame, useDeck, type DeckView } from './deck'
import { SHOW_PARAM } from './SlideShow'

/** Starts the show on this page's address, at slide `at` of those shown. */
export function useStartShow(pageId: string) {
  const [params] = useSearchParams()
  return (at: number, presenter = false) => {
    const next = new URLSearchParams(params)
    next.set(SHOW_PARAM, presenter ? 'presenter' : '1')
    const url = `/p/${pageId}?${next}#${at + 1}`
    if (presenter) window.open(url, `myo-presenter-${pageId}`, 'popup,width=1100,height=700')
    return url
  }
}

export function ShowButtons({ onShow }: { onShow: (presenter: boolean) => void }) {
  return (
    <>
      <Button size="sm" onClick={() => onShow(false)} title="放映"><Presentation size={14} /> 放映</Button>
      <Button size="sm" onClick={() => onShow(true)} title="在新窗口打开演讲者视图：备注、下一页和计时" className="max-lg:hidden"><MonitorPlay size={14} /> 演讲者视图</Button>
    </>
  )
}

const Notice = ({ children }: { children: ReactNode }) => <div className="rounded-md border border-line bg-sunken px-3 py-2 text-[13px] text-ink-soft">{children}</div>

function problemsOf(s: ComposedSlide) {
  return s.missing ? `没有名为「${s.missing}」的布局，已改用 default。内置布局有：${LAYOUTS.join('、')}` : null
}

/** The slide the cursor is on, beside the editor. */
export function CurrentSlide({ md, pageId, properties, line }: { md: string, pageId: string, properties?: PageProperties, line: number }) {
  const view = useDeck(md, pageId, properties)
  if (!view) return null
  const at = slideAt(view.slides.map(s => s.slide), line), s = view.slides[at]
  if (!s) return <div className="text-sm text-muted">还没有内容</div>
  const problem = problemsOf(s)
  return (
    <div className="sticky top-32 space-y-3">
      <DeckStyles view={view} />
      <SlideFrame key={s.index} view={view} slide={s} className="rounded-md border border-line" />
      <div className="flex items-center gap-2 text-xs text-muted">
        <span>第 {at + 1} 页，共 {view.slides.length} 页</span>
        <span>{s.layout}</span>
        {isHidden(s.slide) && <span className="inline-flex items-center gap-1"><EyeOff size={12} /> 放映时跳过</span>}
      </div>
      {view.themeProblem && <Notice>{view.themeProblem}</Notice>}
      {problem && <Notice>{problem}</Notice>}
      {s.slide.note && <div className="border-t border-line pt-3"><div className="mb-1 text-xs text-muted">备注</div><div className="whitespace-pre-wrap text-sm text-ink-soft">{s.slide.note}</div></div>}
    </div>
  )
}

/** All slides, to look through; a click starts the show there. */
export function AllSlides({ md, pageId, properties, onShow }: { md: string, pageId: string, properties?: PageProperties, onShow: (at: number) => void }) {
  const view = useDeck(md, pageId, properties)
  if (!view) return <div className="min-h-80" />
  const missing = view.slides.filter(s => s.missing)
  return (
    <div className="space-y-4">
      <DeckStyles view={view} />
      {view.themeProblem && <Notice>{view.themeProblem}</Notice>}
      {missing.length > 0 && <Notice>{missing.map(s => `第 ${s.index + 1} 页：没有名为「${s.missing}」的布局，已改用 default`).join('；')}</Notice>}
      <div className="grid gap-5 sm:grid-cols-2">
        {view.slides.map(s => <Thumb key={s.index} view={view} slide={s} onShow={onShow} />)}
      </div>
    </div>
  )
}

function Thumb({ view, slide, onShow }: { view: DeckView, slide: ComposedSlide, onShow: (at: number) => void }) {
  const at = view.shown.indexOf(slide)
  return (
    <div className="relative">
      <div inert className={at < 0 ? 'opacity-40' : ''}><SlideFrame view={view} slide={slide} className="rounded-md border border-line" /></div>
      {at >= 0 && <button onClick={() => onShow(at)} aria-label={`从第 ${slide.index + 1} 页开始放映`} className="absolute inset-x-0 top-0 bottom-6 rounded-md hover:ring-2 hover:ring-accent focus-visible:ring-2 focus-visible:ring-accent outline-none" />}
      <div className="mt-1 h-5 text-xs text-muted">{slide.index + 1}{at < 0 && '（放映时跳过）'}</div>
    </div>
  )
}
