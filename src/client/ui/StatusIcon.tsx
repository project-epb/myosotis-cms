import type { ReactNode } from 'react'
import { cx } from './primitives'

export const WARN = '#c58a3a'

/**
 * A small status mark whose card says what it means: a native title shows late, never on touch, and cannot say what
 * the colour means. Focusable so a tap opens it on phones. `align`: the side of the mark the card lines up with.
 */
export function StatusIcon({ icon, label, more, align = 'right', className }: { icon: ReactNode, label: string, more?: ReactNode, align?: 'left' | 'right', className?: string }) {
  return (
    <span className="group/status relative shrink-0">
      <span role="status" aria-label={label} tabIndex={0}
        className={cx('inline-flex items-center justify-center rounded cursor-default outline-none hover:bg-sunken focus-visible:bg-sunken', className ?? 'size-7')}>{icon}</span>
      <span className={cx('pointer-events-none absolute top-full mt-1 z-30 w-max max-w-64 rounded-lg border border-line bg-surface px-3 py-2 text-xs leading-5 text-ink-soft shadow-lg shadow-black/5 opacity-0 translate-y-[-2px] transition duration-100 group-hover/status:opacity-100 group-hover/status:translate-y-0 group-focus-within/status:opacity-100 group-focus-within/status:translate-y-0', align === 'right' ? 'right-0' : 'left-0')}>
        <span className="block text-ink">{label}</span>
        {more}
      </span>
    </span>
  )
}
