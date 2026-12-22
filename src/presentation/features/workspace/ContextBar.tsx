/** @file ContextBar Explicit edit and job targets, scoped to a conversation rather than the visible canvas. */
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Resume } from '../../../domain/resume/Resume'
import type { JobPosting } from '../../../domain/generation/JobPosting'
import type { WorkspaceService } from '../../../bootstrap/wiring/workspace'
import { useServices } from '../../app/ApplicationServicesProvider'
import { useConversationStore } from '../conversation/stores/conversationStore'
import { useRunStore } from '../conversation/stores/runStore'
import { useResumeStore } from '../resume/resumeStore'
import { noFocus, openWorkspacePanel, useWorkspacePanel } from './workspacePanel'
import type { Focus } from './workspacePanel'

export function ContextBar() {
  const { workspace } = useServices()
  return workspace ? <Controls workspace={workspace} /> : null
}
function Controls({ workspace }: { readonly workspace: WorkspaceService }) {
  const root = useServices()
  const key = useConversationStore((s) => s.activeId) ?? 'new'
  const focus = useWorkspacePanel((s) => s.focuses[key] ?? noFocus)
  const choose = useWorkspacePanel((s) => s.choose)
  const visible = useResumeStore((s) => s.resume)
  const busy = useRunStore((s) => s.status !== 'idle')
  const tab = useWorkspacePanel((s) => s.tab)
  const [resumes, setResumes] = useState<readonly Resume[]>([])
  const [jobs, setJobs] = useState<readonly JobPosting[]>([])
  const [pending, setPending] = useState(0)
  const [error, setError] = useState(false)
  const tick = useSyncExternalStore(workspace.desk.subscribe, workspace.desk.snapshot)
  useEffect(() => {
    let live = true
    async function load() {
      const [list, postings] = await Promise.all([root.resume.listResumes(), workspace.listJobs()])
      const target = list.find((row) => row.id === focus.resume)
      const view = target ? await workspace.desk.inspect(target) : null
      if (!live) return
      setResumes(list)
      setJobs(postings)
      setPending(view?.items.length ?? 0)
      setError(false)
    }
    void load().catch(() => {
      if (live) setError(true)
    })
    return () => {
      live = false
    }
  }, [root, workspace, tab, busy, visible, focus.resume, tick])
  return (
    <div className="ws-context" role="group" aria-label="助手工作上下文">
      <select
        title="当前编辑目标；加入对话的其他简历仅供参考"
        aria-label="编辑目标"
        disabled={busy}
        value={focus.resume ?? ''}
        onChange={(e) =>
          choose(key, { resume: resumes.find((row) => row.id === e.target.value)?.id ?? null })
        }
      >
        <option value="">选择编辑目标</option>
        {resumes
          .filter((r) => r.status === 'draft')
          .map((row) => (
            <option key={row.id} value={row.id}>
              {row.title}
            </option>
          ))}
      </select>
      <select
        title="目标岗位"
        aria-label="目标岗位"
        disabled={busy}
        value={focus.job ?? ''}
        onChange={(e) =>
          choose(key, { job: jobs.find((row) => row.id === e.target.value)?.id ?? null })
        }
      >
        <option value="">通用简历</option>
        {jobs.map((row) => (
          <option key={row.id} value={row.id}>
            {row.parsed?.title || row.rawText.slice(0, 32).split('\n')[0]}
          </option>
        ))}
      </select>
      <select
        title="助手修改权限"
        aria-label="助手修改权限"
        value={focus.mode}
        disabled={busy}
        onChange={(e) => choose(key, { mode: e.target.value as Focus['mode'] })}
      >
        <option value="auto">智能审阅</option>
        <option value="review">先审阅</option>
        <option value="apply">直接修改</option>
        <option value="read">仅分析</option>
      </select>
      <button
        type="button"
        title="切换简历正文语言"
        disabled={busy}
        onClick={() => choose(key, { language: focus.language === '中文' ? 'English' : '中文' })}
      >
        {focus.language === '中文' ? '中' : 'EN'}
      </button>
      <button type="button" className="ws-review-link" onClick={() => openWorkspacePanel('review')}>
        {error ? '上下文异常' : pending > 0 ? `审阅 ${pending}` : '审阅'}
      </button>
    </div>
  )
}
