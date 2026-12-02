import { RefreshCw } from 'lucide-react'
import { useOutdated } from '../build'
import { Button, Modal } from './primitives'

/** Shown once the server runs a newer build; it cannot be dismissed, since the old page may no longer work. */
export function UpdateModal() {
  const outdated = useOutdated()
  return (
    <Modal open={outdated} onClose={() => {}} closeButton={false}>
      <div className="px-5 pt-5 pb-4">
        <div className="text-[15px] font-medium mb-1.5">Myosotis 已更新</div>
        <div className="text-sm text-ink-soft">刷新页面以使用新版本。没同步完的内容保存在这台设备上，刷新后会继续同步。</div>
        <div className="mt-4 flex justify-end">
          <Button variant="solid" onClick={() => location.reload()}><RefreshCw size={14} /> 立即刷新</Button>
        </div>
      </div>
    </Modal>
  )
}
