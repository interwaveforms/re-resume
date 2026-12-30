/** @file ContextBar Explicit edit and job targets, scoped to a conversation rather than the visible canvas. */
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Resume } from '../../../domain/resume/Resume'
import type { JobPosting } from '../../../domain/generation/JobPosting'
import type { WorkspaceService } from '../../../bootstrap/wiring/workspace'
import { useServices } from '../../app/ApplicationServicesProvider'
import { Select } from '../../app/components/Select'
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
      <Select
        title="当前编辑目标；加入对话的其他简历仅供参考"
        label="编辑目标"
        disabled={busy}
        value={focus.resume ?? ''}
        options={[
          { value: '', label: '选择编辑目标' },
          ...resumes
            .filter((row) => row.status === 'draft')
            .map((row) => ({ value: row.id, label: row.title })),
        ]}
        onChange={(resume) => choose(key, { resume: resume || null })}
      />
      <Select
        label="目标岗位"
        disabled={busy}
        value={focus.job ?? ''}
        options={[
          { value: '', label: '通用简历' },
          ...jobs.map((row) => ({
            value: row.id,
            label: row.parsed?.title || row.rawText.slice(0, 32).split('\n')[0] || '岗位截图',
          })),
        ]}
        onChange={(job) => choose(key, { job: job || null })}
      />
      <Select<Focus['mode']>
        label="助手修改权限"
        value={focus.mode}
        disabled={busy}
        options={[
          { value: 'auto', label: '智能审阅' },
          { value: 'review', label: '先审阅' },
          { value: 'apply', label: '直接修改' },
          { value: 'read', label: '仅分析' },
        ]}
        onChange={(mode) => choose(key, { mode })}
      />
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
