/** @file ReviewNotice Distinguish a live candidate from a saved resume. */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useServices } from '../../app/ApplicationServicesProvider'
import { useResumeStore } from '../resume/resumeStore'
import { openWorkspacePanel } from '../workspace/workspacePanel'
import type { WorkspaceService } from '../../../bootstrap/wiring/workspace'

export function ReviewNotice() {
  const { workspace } = useServices()
  return workspace ? <Banner workspace={workspace} /> : null
}
function Banner({ workspace }: { readonly workspace: WorkspaceService }) {
  const current = useResumeStore((s) => s.resume)
  const [message, setMessage] = useState('')
  const tick = useSyncExternalStore(workspace.desk.subscribe, workspace.desk.snapshot)
  useEffect(() => {
    let live = true
    if (current)
      void workspace.inspect(current.id).then(
        ({ view }) => {
          if (live)
            setMessage(
              view.items.length
                ? `正在预览 ${view.items.length} 项修改 · ${view.items.some((i) => i.conflict) ? '有冲突，保留你的内容' : '尚未写入草稿'} → 审阅`
                : '',
            )
        },
        () => {
          if (live) setMessage('无法获取审阅状态，请重新打开')
        },
      )
    return () => {
      live = false
    }
  }, [current, tick, workspace])
  if (!message || !current) return null
  return (
    <button type="button" className="ws-review-banner" onClick={() => openWorkspacePanel('review')}>
      {message}
    </button>
  )
}
