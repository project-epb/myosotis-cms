import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import groups from 'virtual:myo-icons'
import { cx, useMediaQuery } from '../primitives'
import { ICON_COLORS, ICON_VARIANTS, searchIcons, step, svgOf, type Icon, type IconLook, type IconVariant } from './icons'

const COLUMNS = 8
const VARIANT_KEY = 'icon-variant'
const ALL = groups.flatMap(g => g.icons)

/** `current`: the icon chosen now, when it is one of these. */
export default function IconTab({ current, disabled, onFile }: { current: IconLook | null, disabled: boolean, onFile: (file: File) => void }) {
  const [search, setSearch] = useState('')
  const [color, setColor] = useState(() => ICON_COLORS.find(c => c.value === current?.color) ?? ICON_COLORS[0])
  const [variant, setVariant] = useState(() => current?.variant ?? (localStorage.getItem(VARIANT_KEY) ?? 'regular') as IconVariant)
  const [active, setActive] = useState(() => Math.max(ALL.findIndex(i => i.name === current?.name), 0))
  const grid = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null)
  // A phone's keyboard would cover the icons.
  const coarse = useMediaQuery('(pointer: coarse)')
  const shown = useMemo(() => {
    if (!search.trim()) return groups
    const icons = searchIcons(ALL, search)
    return icons.length ? [{ label: '搜索结果', icons }] : []
  }, [search])
  // Not scrollIntoView, which would scroll the page as well.
  useLayoutEffect(() => {
    const box = grid.current!, icon = box.querySelector('[role=option][tabindex="0"]')!
    box.scrollTop += icon.getBoundingClientRect().bottom - box.getBoundingClientRect().top - box.clientHeight / 2
  }, [])
  const pick = (icon: Icon) => onFile(new File([svgOf(icon, variant, color.value)], `${icon.label}-${ICON_VARIANTS[variant]}-${color.name}.svg`, { type: 'image/svg+xml' }))
  const focus = (at: number) => {
    if (at < 0) { input.current!.focus(); return }
    setActive(at)
    grid.current!.querySelectorAll<HTMLElement>('[role=option]')[at]?.focus()
  }
  const keys = (e: KeyboardEvent) => {
    if (!e.key.startsWith('Arrow')) return
    e.preventDefault()
    focus(step(shown.map(g => g.icons.length), COLUMNS, active, e.key))
  }
  const searchKeys = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'ArrowDown') { e.preventDefault(); focus(0) }
    if (e.key === 'Enter' && search.trim() && shown.length && !disabled) pick(shown[0].icons[0])
  }
  let at = 0
  return (
    <>
      <div role="radiogroup" aria-label="颜色" className="flex justify-between px-1">
        {ICON_COLORS.map(c => (
          <label key={c.value} title={c.name} className="relative size-7 rounded-full flex items-center justify-center cursor-pointer has-checked:ring-2 has-focus-visible:outline-2 outline-offset-2 outline-accent" style={{ '--tw-ring-color': c.value } as React.CSSProperties}>
            <input type="radio" name="icon-color" aria-label={c.name} checked={c === color} onChange={() => setColor(c)} className="absolute inset-0 opacity-0 cursor-pointer" />
            <span className="size-5 rounded-full" style={{ background: c.value }} />
          </label>
        ))}
      </div>
      <div className="shrink-0 flex gap-2">
        <input ref={input} autoFocus={!coarse} type="search" value={search} onChange={e => { setSearch(e.target.value); setActive(0) }} onKeyDown={searchKeys} aria-label="搜索图标" placeholder="搜索图标"
          className="flex-1 min-w-0 h-8 rounded-md bg-sunken px-2.5 text-sm outline-none" />
        <div role="radiogroup" aria-label="样式" className="flex items-center gap-0.5 rounded-md bg-sunken p-0.5 text-sm">
          {(Object.keys(ICON_VARIANTS) as IconVariant[]).map(v => (
            <label key={v} className="relative h-7 px-2 rounded flex items-center text-muted cursor-pointer has-checked:bg-surface has-checked:text-ink has-focus-visible:outline-2 outline-accent">
              <input type="radio" name="icon-variant" checked={v === variant} onChange={() => { setVariant(v); localStorage.setItem(VARIANT_KEY, v) }} className="absolute inset-0 opacity-0 cursor-pointer" />
              {ICON_VARIANTS[v]}
            </label>
          ))}
        </div>
      </div>
      <div ref={grid} role="listbox" aria-label="图标" onKeyDown={keys} className="flex-1 min-h-0 overflow-y-auto overscroll-contain" style={{ color: color.value }}>
        {shown.map(g => (
          <div key={g.label} role="group" aria-label={g.label}>
            <div aria-hidden className="px-1 py-1.5 text-xs text-muted">{g.label}</div>
            <div className="grid grid-cols-8">
              {g.icons.map(icon => {
                const i = at++, chosen = icon.name === current?.name && variant === current.variant && color.value === current.color
                return (
                  <button key={icon.name} type="button" role="option" aria-selected={chosen} aria-label={icon.label} title={icon.label} disabled={disabled} tabIndex={i === active ? 0 : -1} onClick={() => pick(icon)}
                    className={cx('h-10 rounded-md flex items-center justify-center hover:bg-sunken focus-visible:bg-sunken outline-none focus-visible:ring-2 ring-inset ring-accent', chosen && 'ring-2')}>
                    <svg width="24" height="24" viewBox="0 0 256 256" fill="currentColor" aria-hidden dangerouslySetInnerHTML={{ __html: icon.shapes[variant] }} />
                  </button>
                )
              })}
            </div>
          </div>
        ))}
        {!shown.length && <div className="py-10 text-center text-sm text-muted">没有找到这样的图标</div>}
      </div>
    </>
  )
}
