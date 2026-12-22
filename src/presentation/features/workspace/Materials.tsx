/** @file Materials Import local text and verify individual statements before reuse. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { sourcePassages } from '../../../application/workspace/extractSource'
import type { ExtractedCandidate } from '../../../application/workspace/extractSource'
import { confirmExtraction } from '../../../application/workspace/extractConfirmation'
import { MODULE_FIELDS } from '../../../domain/info/InfoFieldValue'
import { MODULE_DESCRIPTORS } from '../../../domain/info/InfoModuleKind'
import type { SourceMaterial } from '../../../domain/workspace/Workspace'
import { useProviderStore } from '../conversation/stores/providerStore'
import { useShellStore } from '../../app/stores/shellStore'
import type { WorkspaceService } from '../../../bootstrap/wiring/workspace'
import { CUSTOM_TITLE_FIELD } from '../../../domain/info/InfoFieldValue'
import { useServices } from '../../app/ApplicationServicesProvider'
import { isInfoStoreConnected, useInfoStore } from '../info/stores/infoStore'
import { useConversationStore } from '../conversation/stores/conversationStore'
import { openWorkspacePanel } from './workspacePanel'
import { useRunStore } from '../conversation/stores/runStore'

interface ExtractionProps {
  readonly workspace: WorkspaceService
  readonly source: SourceMaterial
  readonly busy: boolean
  readonly running: boolean
  readonly run: (task: () => Promise<void>) => Promise<void>
}

function ExtractionPanel({ workspace, source, busy, running, run }: ExtractionProps) {
  const root = useServices()
  const selected = useProviderStore((state) =>
    state.providers.find((row) => row.config.id === state.activeProviderId),
  )
  const [page, setPage] = useState(0)
  const [drafts, setDrafts] = useState<readonly ExtractedCandidate[]>([])
  const [notice, setNotice] = useState('')
  const [extracting, setExtracting] = useState(false)
  const [autoSave, setAutoSave] = useState(true)
  const controller = useRef<AbortController | null>(null)
  const passages = sourcePassages(source.body)
  const passage = passages[page] ?? ''
  useEffect(() => () => controller.current?.abort(), [])

  async function extract() {
    if (!selected || root.appInfo.runtime !== 'tauri' || controller.current) return
    const abort = new AbortController()
    controller.current = abort
    setExtracting(true)
    setNotice('正在提取，尚未写入信息库…')
    try {
      const result = await workspace.extractSource({
        sourceId: source.id,
        passage: page,
        consent: true,
        signal: abort.signal,
        providerId: selected.config.id,
        modelId: selected.config.modelId,
      })
      if (abort.signal.aborted) return
      const pending: ExtractedCandidate[] = []
      let saved = 0
      for (const candidate of result.candidates) {
        if (abort.signal.aborted) break
        if (!autoSave || candidate.concerns.length) {
          pending.push(candidate)
          continue
        }
        try {
          await confirmExtraction(workspace.session, root.info, candidate, true)
          saved += 1
        } catch (error) {
          pending.push({
            ...candidate,
            concerns: [error instanceof Error ? error.message : '入库未完成，请核实。'],
          })
        }
      }
      if (saved > 0 && isInfoStoreConnected()) await useInfoStore.getState().refresh()
      setDrafts(pending)
      const skipped = result.omitted
        ? `已略过 ${result.omitted} 条重复、字段异常或找不到原文的建议。`
        : ''
      setNotice(
        `已保存或关联 ${saved} 条，${pending.length} 条待核实。${skipped}未确认的建议仅保留在此页。`,
      )
    } catch (failure) {
      setNotice('')
      throw failure
    } finally {
      controller.current = null
      setExtracting(false)
    }
  }

  function dismiss(candidate: ExtractedCandidate) {
    setDrafts((items) => items.filter((row) => row !== candidate))
  }

  return (
    <section aria-label="模型提取经历">
      <h3>按简历模块提取</h3>
      {root.appInfo.runtime === 'browser' ? (
        <p>浏览器预览不发送素材，请在桌面应用中使用模型提取。</p>
      ) : !selected ? (
        <div className="ws-actions">
          <button
            type="button"
            onClick={() => {
              openWorkspacePanel(null)
              useShellStore.getState().openSettings('model')
            }}
          >
            配置或解锁模型服务
          </button>
        </div>
      ) : (
        <>
          <p>
            仅发送下方片段至 {selected.config.name} · {selected.config.modelId}
            ，不附带其他资料，可能计费。已遮盖识别出的手机号和邮箱，请检查其余隐私信息。
          </p>
          {passages.length > 1 ? (
            <label>
              选择片段
              <select
                value={page}
                disabled={busy || drafts.length > 0}
                onChange={(event) => {
                  setPage(Number(event.target.value))
                  setNotice('')
                }}
              >
                {passages.map((text, index) => (
                  <option key={index} value={index}>
                    第 {index + 1} 段 · {text.length} 字
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <details>
            <summary>预览将发送的内容（{passage.length} 字）</summary>
            <p className="ws-raw">{passage}</p>
          </details>
          <label>
            <input
              type="checkbox"
              checked={autoSave}
              disabled={busy}
              onChange={(e) => setAutoSave(e.target.checked)}
            />{' '}
            自动保存原文明示且字段完整的事实，其他内容逐条核实
          </label>
          <div className="ws-actions">
            {extracting ? (
              <button type="button" onClick={() => controller.current?.abort()}>
                停止提取
              </button>
            ) : (
              <button
                type="button"
                className="ws-primary"
                disabled={busy || running || drafts.length > 0}
                onClick={() => void run(extract)}
              >
                授权发送此段并提取
              </button>
            )}
            {drafts.length > 0 ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setDrafts([])
                  setNotice('')
                }}
              >
                放弃剩余建议
              </button>
            ) : null}
          </div>
        </>
      )}
      {notice ? <p role="status">{notice}</p> : null}
      {drafts.map((candidate) => (
        <CandidateCard
          key={JSON.stringify([candidate.moduleKind, candidate.fields])}
          candidate={candidate}
          busy={busy}
          skip={() => {
            dismiss(candidate)
            setNotice('已跳过，不会写入信息库。')
          }}
          accept={(fields, checked) =>
            void run(async () => {
              const result = await confirmExtraction(
                workspace.session,
                root.info,
                { ...candidate, fields },
                checked,
              )
              dismiss(candidate)
              setNotice(`${result.reused ? '已关联已有条目' : '已确认入库'}：${result.entry.title}`)
              if (isInfoStoreConnected()) await useInfoStore.getState().refresh()
            })
          }
        />
      ))}
    </section>
  )
}

interface CandidateProps {
  readonly candidate: ExtractedCandidate
  readonly busy: boolean
  readonly skip: () => void
  readonly accept: (fields: Readonly<Record<string, string>>, checked: boolean) => void
}

function CandidateCard({ candidate, busy, skip, accept }: CandidateProps) {
  const [fields, setFields] = useState(candidate.fields)
  const [checked, setChecked] = useState(false)
  const uncertain = candidate.concerns.length > 0
  const descriptors = MODULE_FIELDS[candidate.moduleKind].filter(
    (field) => field.required || candidate.fields[field.key],
  )
  return (
    <article>
      <h3>
        {MODULE_DESCRIPTORS[candidate.moduleKind].label} · {uncertain ? '待核实' : '原文明示'}
      </h3>
      <p className="ws-raw">原文：{candidate.evidence}</p>
      {uncertain ? <p>{candidate.concerns.join('；')}</p> : null}
      {descriptors.map((field) => {
        const value = fields[field.key] ?? ''
        const change = (next: string) => {
          setFields({ ...fields, [field.key]: next })
          setChecked(false)
        }
        const date = field.type === 'date' || field.type === 'dateOrPresent'
        return (
          <label key={field.key}>
            {field.label}
            {field.required ? '（必填）' : ''}
            {field.options ? (
              <select
                value={value}
                disabled={busy}
                onChange={(event) => change(event.target.value)}
              >
                <option value="">请选择</option>
                {field.options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            ) : field.type === 'textarea' ? (
              <textarea
                rows={3}
                disabled={busy}
                value={value}
                maxLength={field.maxLength ?? undefined}
                onChange={(event) => change(event.target.value)}
              />
            ) : (
              <input
                disabled={busy}
                value={value}
                maxLength={field.maxLength ?? undefined}
                placeholder={date ? '年份或年月，如 2024、2024-06' : '请根据原文补充'}
                onChange={(event) => change(event.target.value)}
              />
            )}
          </label>
        )
      })}
      {uncertain ? (
        <label>
          <input
            type="checkbox"
            disabled={busy}
            checked={checked}
            onChange={(event) => setChecked(event.target.checked)}
          />
          我已核实以上内容和个人贡献
        </label>
      ) : null}
      <div className="ws-actions">
        <button
          type="button"
          disabled={busy || (uncertain && !checked)}
          className="ws-primary"
          onClick={() => accept(fields, !uncertain || checked)}
        >
          确认此条入库
        </button>
        <button type="button" disabled={busy} onClick={skip}>
          跳过此条
        </button>
      </div>
    </article>
  )
}

export function Materials({ workspace }: { readonly workspace: WorkspaceService }) {
  const { session } = workspace
  const root = useServices()
  const directory = useSyncExternalStore(session.subscribe, session.snapshot)
  const sources = directory.materials.filter((s) => s.spaceId === session.id)
  const [selected, setSelected] = useState<string | null>(sources[0]?.id ?? null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [error, setError] = useState('')
  const [work, setWork] = useState(false)
  const active = sources.find((s) => s.id === selected)
  const running = useRunStore((s) => s.status !== 'idle')
  async function run(task: () => Promise<void>) {
    if (work) return
    setWork(true)
    setError('')
    try {
      await task()
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法处理这份资料。')
    } finally {
      setWork(false)
    }
  }
  async function decide(id: string, confirm: boolean) {
    const fact = active?.facts.find((row) => row.id === id)
    if (!active || !fact || fact.entry) return
    let entry: string | null = null
    if (confirm) {
      const name = session.id === 'home' ? '经历要点' : `经历要点 · ${session.id.slice(0, 8)}`
      const library = await root.info.listEntries()
      const module =
        library.customModules.find((m) => m.name === name) ??
        (
          await root.info.createCustomModule({
            name,
            fields: [{ label: '内容', type: 'textarea', required: true, maxLength: 2000 }],
          })
        ).module
      const field = module.fields[0]
      if (!field) throw new Error('请先补充模块的内容字段。')
      const existing = library.entries.find(
        (row) =>
          row.customModuleId === module.id &&
          row.title === active.title &&
          row.fields[field.key] === fact.text,
      )
      entry =
        existing?.id ??
        (
          await root.info.createEntry({
            moduleKind: 'custom',
            customModuleId: module.id,
            origin: 'user',
            fields: { [CUSTOM_TITLE_FIELD.key]: active.title, [field.key]: fact.text },
          })
        ).entry.id
    }
    await session.change((copy) => {
      const row = copy.materials.find((s) => s.id === active.id)?.facts.find((f) => f.id === id)
      if (!row) throw new Error('素材已经变化，请重新打开。')
      row.status = confirm ? 'confirmed' : 'rejected'
      row.entry = entry
    })
    if (isInfoStoreConnected()) await useInfoStore.getState().refresh()
  }
  function interview() {
    if (!active) return
    const chat = useConversationStore.getState()
    if (chat.composer.text.trim()) {
      setError('请先处理对话中尚未发送的内容。')
      return
    }
    chat.setComposerText(
      `请围绕以下素材访谈我。只整理明确事实，区分团队成果与个人贡献，冲突处先向我确认，不得虚构数据。\n\n${active.body}`,
    )
    openWorkspacePanel(null)
    chat.requestComposerFocus()
  }
  return (
    <div className="ws-columns">
      <div className="ws-index">
        <button className="ws-primary" type="button" onClick={() => setSelected(null)}>
          ＋ 添加素材
        </button>
        {sources.map((s) => (
          <button
            type="button"
            key={s.id}
            onClick={() => setSelected(s.id)}
            aria-pressed={selected === s.id}
          >
            {s.title}
            <small>{s.facts.filter((f) => f.status === 'confirmed').length} 条已入库</small>
          </button>
        ))}
        <button type="button" onClick={() => openWorkspacePanel('jobs')}>
          查看岗位匹配 →
        </button>
      </div>
      <div className="ws-details">
        {error && <p role="alert">{error}</p>}
        {!active ? (
          <>
            <h2>把经历留在这里</h2>
            <p>粘贴项目笔记或导入已有简历。正文留在本机，只有主动发送的片段才会用于模型分析。</p>
            <label>
              从文件提取文字
              <input
                type="file"
                disabled={work}
                accept=".md,.txt,.pdf,.docx"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file)
                    void run(async () => {
                      const text = await workspace.readMaterial(file)
                      if (!text.trim() || text.length > 100000)
                        throw new Error('文档为空或超过 100,000 字，请分段导入。')
                      setTitle(file.name.slice(0, 80))
                      setBody(text)
                    })
                }}
              />
            </label>
            <label>
              经历名称
              <input
                maxLength={80}
                placeholder="例如：画布性能优化"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label>
              原始素材
              <textarea
                rows={9}
                maxLength={100000}
                placeholder="记录你做了什么、遇到的难点和结果…"
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
            </label>
            <button
              type="button"
              disabled={work || !body.trim()}
              className="ws-primary"
              onClick={() =>
                void run(async () => {
                  setSelected(await workspace.addSource(title, body))
                  setBody('')
                  setTitle('')
                })
              }
            >
              保存到本机并拆分
            </button>
          </>
        ) : (
          <>
            <h2>{active.title}</h2>
            <details>
              <summary>查看原始素材</summary>
              <p className="ws-raw">{active.body}</p>
            </details>
            <div className="ws-actions">
              <button type="button" disabled={running} onClick={interview}>
                将原文放入对话草稿
              </button>
            </div>
            <ExtractionPanel
              key={active.id}
              workspace={workspace}
              source={active}
              busy={work}
              running={running}
              run={run}
            />
            <h3>核对经历要点</h3>
            <p>
              本机按段落和标点拆出前 100
              条候选，也会记录结构化入库时引用的原文。直接确认未分类的句子会保存为自定义经历要点。
            </p>
            {active.facts.map((fact) => (
              <article key={fact.id}>
                <div>{fact.text}</div>
                {fact.entry ? (
                  <small>已确认 · 可在简历信息中编辑</small>
                ) : (
                  <div className="ws-actions">
                    <button
                      type="button"
                      disabled={work}
                      onClick={() => void run(() => decide(fact.id, true))}
                    >
                      确认入库
                    </button>
                    {fact.status === 'pending' ? (
                      <button
                        type="button"
                        disabled={work}
                        onClick={() => void run(() => decide(fact.id, false))}
                      >
                        跳过
                      </button>
                    ) : (
                      <small>已跳过</small>
                    )}
                  </div>
                )}
              </article>
            ))}
          </>
        )}
      </div>
    </div>
  )
}
