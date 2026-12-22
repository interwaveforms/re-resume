/** @file ReviewPanel Compare suggestions to the current draft, not to a stale preview. */
import { useState, useEffect, useSyncExternalStore } from 'react'
import type { WorkspaceService } from '../../../bootstrap/wiring/workspace'
import type { Resume } from '../../../domain/resume/Resume'
import { useServices } from '../../app/ApplicationServicesProvider'
import { useResumeStore } from '../resume/resumeStore'
import { useConversationStore } from '../conversation/stores/conversationStore'
import { useWorkspacePanel } from '../workspace/workspacePanel'
import { useRunStore } from '../conversation/stores/runStore'

export function ReviewPanel({ workspace }: { readonly workspace: WorkspaceService }) {
  const root = useServices()
  const key = useConversationStore((s) => s.activeId) ?? 'new'
  const focus = useWorkspacePanel((s) => s.focuses[key])
  const visible = useResumeStore((s) => s.selectedId)
  const [id, select] = useState(focus?.resume ?? visible)
  const [list, setList] = useState<readonly Resume[]>([])
  const [state, setState] = useState<Awaited<ReturnType<WorkspaceService['inspect']>> | null>(null)
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const busy = useRunStore((s) => s.status !== 'idle')
  const tick = useSyncExternalStore(workspace.desk.subscribe, workspace.desk.snapshot)
  useEffect(() => {
    let live = true
    async function load() {
      const drafts = (await root.resume.listResumes()).filter((r) => r.status === 'draft')
      const chosen = drafts.find((r) => r.id === id) ?? drafts[0]
      const row = chosen ? await workspace.inspect(chosen.id) : null
      if (live) {
        setList(drafts)
        setState(row)
      }
    }
    void load().catch(() => {
      if (live) setError('无法读取待审阅内容。')
    })
    return () => {
      live = false
    }
  }, [workspace, root, id, tick, busy])
  async function decide(item: string | null, accept: boolean) {
    if (working || busy || !state) return
    setWorking(true)
    setError('')
    try {
      await workspace.desk.decide(state.resume, state.view.version, item, accept)
      if (visible === state.resume.id) await useResumeStore.getState().reload(visible)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '请重新确认修改。')
    } finally {
      setWorking(false)
    }
  }
  const changes = state?.view.items ?? []
  const disabled = working || busy
  return (
    <div className="ws-columns">
      <div className="ws-index">
        <h3>当前空间的草稿</h3>
        {list.map((row) => (
          <button
            type="button"
            aria-pressed={state?.resume.id === row.id}
            key={row.id}
            onClick={() => {
              select(row.id)
              setState(null)
              setError('')
            }}
          >
            {row.title}
          </button>
        ))}
      </div>
      <div className="ws-details">
        <h2>{state?.resume.title ?? '变更审阅'}</h2>
        {error && <p role="alert">{error}</p>}
        {changes.length === 0 ? (
          <p>暂无待确认的建议。选定编辑目标，让助手优化现有简历后，可以在这里逐项比较和采纳。</p>
        ) : (
          <>
            <div className="ws-actions">
              <strong>{changes.length} 项建议</strong>
              <button type="button" disabled={disabled} onClick={() => void decide(null, false)}>
                拒绝无冲突项
              </button>
              <button
                className="ws-primary"
                type="button"
                disabled={disabled}
                onClick={() => void decide(null, true)}
              >
                接受无冲突项
              </button>
            </div>
            {changes.map((item) => (
              <article key={item.key}>
                <strong>{item.label}</strong>
                {item.conflict && (
                  <p role="alert">你也修改过这部分，批量操作会跳过它。请单独选择。</p>
                )}
                <div className="ws-diff">
                  <div>
                    <small>当前草稿</small>
                    {item.before}
                  </div>
                  <div>
                    <small>助手建议</small>
                    {item.after}
                  </div>
                </div>
                <div className="ws-actions">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => void decide(item.key, false)}
                  >
                    保留当前
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => void decide(item.key, true)}
                  >
                    {item.conflict ? '以建议替换我的修改' : '接受建议'}
                  </button>
                </div>
              </article>
            ))}
          </>
        )}
      </div>
    </div>
  )
}
