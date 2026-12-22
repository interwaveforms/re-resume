/** @file Jobs Save a job locally first. Analysis and sending are always separate actions. */
import { useEffect, useState } from 'react'
import { useServices } from '../../app/ApplicationServicesProvider'
import type { WorkspaceService } from '../../../bootstrap/wiring/workspace'
import { useShellStore } from '../../app/stores/shellStore'
import { useConversationStore } from '../conversation/stores/conversationStore'
import { useResumeStore } from '../resume/resumeStore'
import { openWorkspacePanel, useWorkspacePanel } from './workspacePanel'
import { evidence, suggestSelection } from '../../../application/workspace/match'
import type { JobPosting } from '../../../domain/generation/JobPosting'
import type { InfoEntry } from '../../../domain/info/InfoEntry'
import type { Resume } from '../../../domain/resume/Resume'
import type { LayoutBlock } from '../../../domain/resume/Layout'
import { useRunStore } from '../conversation/stores/runStore'

const titleOf = (job: JobPosting) =>
  (job.parsed?.title || job.rawText.split('\n')[0] || '岗位截图').slice(0, 80)
function companyOf(job: JobPosting): string | null {
  return (
    job.parsed?.company || (/^公司：([^\n]+)/mu.exec(job.rawText)?.[1]?.trim().slice(0, 80) ?? null)
  )
}
export function Jobs({ workspace }: { readonly workspace: WorkspaceService }) {
  const root = useServices()
  const [jobs, setJobs] = useState<readonly JobPosting[]>([])
  const [entries, setEntries] = useState<readonly InfoEntry[]>([])
  const [resumes, setResumes] = useState<readonly Resume[]>([])
  const [blocks, setBlocks] = useState<readonly LayoutBlock[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [role, setRole] = useState('')
  const [company, setCompany] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [compare, setCompare] = useState('')
  const [adding, setAdding] = useState(false)
  const run = useRunStore((s) => s.status)
  const currentKey = useConversationStore((s) => s.activeId) ?? 'new'
  const focus = useWorkspacePanel((s) => s.focuses[currentKey])
  const choose = useWorkspacePanel((s) => s.choose)
  const target = resumes.find((item) => item.id === compare)
  useEffect(() => {
    let live = true
    void Promise.all([
      workspace.listJobs(),
      root.info.listEntries(),
      root.resume.listResumes(),
    ]).then(
      ([list, data, docs]) => {
        if (!live) return
        setJobs(list)
        setEntries(data.entries)
        setResumes(docs)
        setActive(focus?.job ?? list[0]?.id ?? null)
        setCompare(focus?.resume ?? '')
      },
      () => {
        if (live) setError('无法载入岗位和简历。')
      },
    )
    return () => {
      live = false
    }
  }, [root, workspace, focus])
  useEffect(() => {
    let live = true
    if (target)
      void root.resume.renderResume(target.id).then(
        (res) => {
          if (live) setBlocks(res.materialized.blocks)
        },
        () => {
          if (live) setError('无法读取对照简历。')
        },
      )
    return () => {
      live = false
    }
  }, [root, target])
  const current = jobs.find((row) => row.id === active)
  const lines = current ? evidence(current, entries, target ? blocks : []) : []
  const linked = resumes.filter((r) => r.targetJob?.jobPostingId === current?.id && current)
  async function perform(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '操作失败，请重试。')
    } finally {
      setBusy(false)
    }
  }
  async function save() {
    const job = await workspace.saveJob(role, text, company)
    setJobs([job, ...jobs])
    setActive(job.id)
    setAdding(false)
    setRole('')
    setText('')
    setCompany('')
    setQuery('')
  }
  async function analyze() {
    if (!current) return
    if (root.appInfo.runtime === 'browser')
      throw new Error('开发预览不发送岗位信息。请在桌面版配置模型后分析。')
    const result = await root.conversation.parseJobPosting({ jobPostingId: current.id })
    if (!result.ok) throw new Error(result.error.detail)
    setJobs(await workspace.listJobs())
  }
  async function draft() {
    if (!current) return
    const title = titleOf(current)
    const selection = suggestSelection(current, entries)
    if (!selection.length) throw new Error('暂无相关素材。请先完善简历信息，或交给助手追问。')
    const result = await root.resume.createResume({
      title,
      targetJob: { title, jobPostingId: current.id, company: companyOf(current) },
      initialSelection: selection,
    })
    choose(currentKey, { job: current.id, resume: result.resumeId })
    useShellStore.getState().setRightPanel('resume')
    useResumeStore
      .getState()
      .requestAgentReveal({ resumeId: result.resumeId, revisionId: result.revisionId })
    openWorkspacePanel(null)
  }
  function compose() {
    if (!current) return
    const chat = useConversationStore.getState()
    if (chat.composer.text.trim()) {
      setError('请先处理尚未发送的对话内容。')
      return
    }
    choose(currentKey, { job: current.id, resume: null, mode: 'auto' })
    chat.setComposerText(
      '针对这个岗位，结合已确认的事实创建一份新简历。先说明选材依据；只在关键事实不清楚时追问。',
    )
    openWorkspacePanel(null)
    chat.requestComposerFocus()
  }
  return (
    <div className="ws-columns">
      <div className="ws-index">
        <button type="button" className="ws-primary" onClick={() => setAdding(true)}>
          ＋ 收藏岗位
        </button>
        <input
          type="search"
          aria-label="搜索岗位"
          placeholder="搜索岗位或公司"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {jobs
          .filter((job) => job.rawText.toLowerCase().includes(query.toLowerCase()))
          .map((job) => (
            <button
              type="button"
              key={job.id}
              aria-pressed={!adding && current?.id === job.id}
              onClick={() => {
                setAdding(false)
                setActive(job.id)
                setError('')
              }}
            >
              {titleOf(job)}
              <small>{companyOf(job) || (job.parsed ? '已提取要求' : '未分析')}</small>
            </button>
          ))}
      </div>
      <div className="ws-details">
        {error && <p role="alert">{error}</p>}
        {adding || !current ? (
          <>
            <h2>保存一份岗位描述</h2>
            <p>先保存到本机，之后随时分析或制作简历。截图可在对话中发送给视觉模型。</p>
            <div className="ws-row">
              <label>
                职位
                <input
                  maxLength={80}
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  placeholder="如：前端工程师"
                />
              </label>
              <label>
                公司
                <input
                  maxLength={80}
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  placeholder="可选"
                />
              </label>
            </div>
            <label>
              招聘原文
              <textarea
                rows={10}
                maxLength={20000}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="粘贴工作职责、硬性要求和加分项…"
              />
            </label>
            <button
              type="button"
              className="ws-primary"
              disabled={!text.trim() || busy}
              onClick={() => void perform(save)}
            >
              保存到岗位库
            </button>
          </>
        ) : (
          <>
            <h2>{titleOf(current)}</h2>
            <details open={!current.parsed}>
              <summary>岗位原文</summary>
              <p className="ws-raw">{current.rawText}</p>
            </details>
            <div className="ws-actions">
              <button type="button" disabled={busy} onClick={() => void perform(analyze)}>
                {busy ? '处理中…' : '发送给模型分析'}
              </button>
              <button type="button" disabled={busy} onClick={() => void perform(draft)}>
                本地组装草稿
              </button>
              <button
                type="button"
                className="ws-primary"
                disabled={busy || run !== 'idle'}
                onClick={compose}
              >
                交给助手创作
              </button>
            </div>
            {current.parsed && (
              <details open>
                <summary>模型提取的岗位要求</summary>
                <p>{current.parsed.keywords.join(' · ')}</p>
                {current.parsed.responsibilities.map((item, index) => (
                  <div key={index}>{item}</div>
                ))}
              </details>
            )}
            <h3>经历与简历对照</h3>
            <select
              aria-label="选择对照简历"
              value={compare}
              onChange={(e) => {
                setCompare(e.target.value)
                setBlocks([])
              }}
            >
              <option value="">选择简历以检查实际呈现</option>
              {resumes.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
            <p>
              本地关键词命中：事实库 {lines.filter((row) => row.hits.length).length} /{' '}
              {lines.length}
              {target &&
                ` · 简历 ${lines.filter((row) => row.present.length).length} / ${lines.length}`}
              。命中不等于符合要求，缺失不代表没有能力。
            </p>
            {lines.map(({ line, hits, present }) => (
              <article key={line}>
                <strong>{line}</strong>
                <p>
                  {hits.length
                    ? `相关经历：${hits
                        .slice(0, 3)
                        .map(({ entry }) => entry.title)
                        .join('、')}`
                    : '资料不足 · 可补充经历'}
                </p>
                {target && (
                  <small>
                    {present.length
                      ? `正文已出现：${present.slice(0, 6).join('、')}`
                      : '当前简历未体现'}
                  </small>
                )}
              </article>
            ))}
            {linked.length > 0 && (
              <>
                <h3>关联简历</h3>
                {linked.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      setBlocks([])
                      setCompare(r.id)
                    }}
                  >
                    {r.title}
                  </button>
                ))}
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}
