import { LayoutGrid, SquareKanban, Table2, type LucideIcon } from 'lucide-react'
import type { ViewDef } from '@/shared/model'

const ICON: Record<ViewDef['type'], LucideIcon> = { table: Table2, gallery: LayoutGrid, board: SquareKanban }

export function ViewIcon({ type, size = 14, className }: { type: ViewDef['type'], size?: number, className?: string }) {
  const Icon = ICON[type]
  return <Icon size={size} className={className} />
}
