/** @file SpaceSettings Explicit workspace grants, separated from outbound model access. */
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { WorkspaceService } from '../../../bootstrap/wiring/workspace'
import type { InfoEntry } from '../../../domain/info/InfoEntry'
import { moduleDescriptor } from '../../../domain/info/InfoModuleKind'
import type { Directory, Sharing } from '../../../domain/workspace/Workspace'
import { useApplicationRebuild } from '../../app/ApplicationServicesProvider'
import { useRunStore } from '../conversation/stores/runStore'
import { useConversationStore } from '../conversation/stores/conversationStore'
import { requestInfoPanelClose } from '../info/panelBridge'
import { openWorkspacePanel, useWorkspacePanel } from './workspacePanel'

const policies = [
  ['all', '全部非私密', '包含以后新增的资料'],
  ['selected', '选择性共享', '仅使用指定资料'],
  ['independent', '独立使用', '不共享已有资料'],
] as const
function toggle(list: string[], id: string) {
  return list.includes(id) ? list.filter((item) => item !== id) : [...list, id]
}
export function SpaceSettings({ workspace }: { readonly workspace: WorkspaceService }) {
  const { session } = workspace
  const directory = useSyncExternalStore(session.subscribe, session.snapshot)
  const rebuild = useApplicationRebuild()
  const running = useRunStore((s) => s.status !== 'idle')
  const [action, setAction] = useState<'edit' | 'space' | 'profile'>('edit')
  const [name, setName] = useState(session.space.name)
  const [person, setPerson] = useState(session.profile.name)
  const [sharing, setSharing] = useState<Sharing>(session.space.sharing)
  const [selected, setSelected] = useState(session.space.selected)
  const [future, setFuture] = useState(session.space.future)
  const [preferences, setPreferences] = useState(session.space.preferences)
  const [general, setGeneral] = useState(session.profile.preferences)
  const [privateEntries, setPrivate] = useState(directory.privateEntries)
  const [allow, setAllow] = useState(session.space.allowLibrary)
  const [remember, setRemember] = useState(session.space.remember !== false)
  const [rules, setRules] = useState(session.space.rules ?? [])
  const conversation = useConversationStore((s) => s.activeId)
  const focus = useWorkspacePanel((s) => s.focuses[conversation ?? 'new'])
  const contexts = [
    { scope: 'job', label: '当前目标岗位', id: focus?.job },
    { scope: 'resume', label: '当前编辑简历', id: focus?.resume },
    { scope: 'conversation', label: '当前对话', id: conversation },
  ] as const
  const [rows, setRows] = useState<readonly InfoEntry[]>([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    let active = true
    void workspace.profileEntries().then(
      (data) => {
        if (active) setRows(data)
      },
      () => {
        if (active) setError('无法读取身份资料。')
      },
    )
    return () => {
      active = false
    }
  }, [workspace])
  function start(mode: typeof action) {
    setAction(mode)
    setName(mode === 'edit' ? session.space.name : mode === 'profile' ? '个人求职' : '')
    setPerson(mode === 'profile' ? '' : session.profile.name)
    setSharing(mode === 'edit' ? session.space.sharing : 'all')
    setSelected(mode === 'edit' ? session.space.selected : [])
    setPreferences(mode === 'edit' ? session.space.preferences : '')
    setGeneral(mode === 'profile' ? '' : session.profile.preferences)
    setFuture(mode === 'edit' ? session.space.future : false)
    setPrivate(directory.privateEntries)
    setAllow(mode !== 'edit' || session.space.allowLibrary)
    setRules(session.space.rules ?? [])
    setRemember(session.space.remember !== false)
    setError('')
  }
  function commit(change: (copy: Directory) => void) {
    if (running || saving) return
    const composer = useConversationStore.getState().composer
    if (composer.text || composer.attachments.length || composer.contexts.length) {
      setError('请先处理对话框内尚未发送的内容，再切换或修改空间。')
      return
    }
    requestInfoPanelClose(() => {
      setSaving(true)
      void session.change(change).then(
        () => {
          useWorkspacePanel.setState({ focuses: {} })
          openWorkspacePanel(null)
          rebuild()
        },
        (reason: unknown) => {
          setSaving(false)
          setError(reason instanceof Error ? reason.message : '无法保存工作空间。')
        },
      )
    })
  }
  function submit() {
    if (!name.trim() || !person.trim()) {
      setError('请填写身份与工作空间名称。')
      return
    }
    commit((copy) => {
      const profileId = action === 'profile' ? session.source.next() : session.profile.id
      const id = action === 'edit' ? session.id : session.source.next()
      if (
        copy.spaces.some((s) => s.id !== id && s.profileId === profileId && s.name === name.trim())
      )
        throw new Error('此身份中已有同名空间。')
      if (action === 'profile')
        copy.profiles.push({ id: profileId, name: person.trim(), preferences: general })
      if (action === 'edit') {
        const profile = copy.profiles.find((p) => p.id === profileId)
        if (profile) {
          profile.name = person.trim()
          profile.preferences = general
        }
        copy.privateEntries = privateEntries
      }
      const modules = [
        ...new Set(rows.filter((row) => selected.includes(row.id)).map((row) => row.moduleKind)),
      ]
      const space = {
        id,
        name: name.trim(),
        profileId,
        preferences,
        sharing,
        selected: sharing === 'selected' ? selected : [],
        modules,
        future: sharing === 'selected' && future,
        allowLibrary: allow,
        remember: action === 'edit' ? remember : true,
        rules: action === 'edit' ? rules : [],
      }
      if (action === 'edit') copy.spaces = copy.spaces.map((row) => (row.id === id ? space : row))
      else copy.spaces.push(space)
      copy.active = id
    })
  }
  return (
    <div className="ws-columns">
      <div className="ws-index">
        <button type="button" onClick={() => start('profile')}>
          ＋ 新建身份
        </button>
        {directory.profiles.map((profile) => (
          <div key={profile.id}>
            <h3>{profile.name}</h3>
            {directory.spaces
              .filter((space) => space.profileId === profile.id)
              .map((space) => (
                <button
                  type="button"
                  key={space.id}
                  aria-pressed={space.id === session.id && action === 'edit'}
                  disabled={running || saving}
                  onClick={() =>
                    space.id === session.id
                      ? start('edit')
                      : commit((d) => {
                          d.active = space.id
                        })
                  }
                >
                  {space.name}
                </button>
              ))}
            {profile.id === session.profile.id && (
              <button type="button" onClick={() => start('space')}>
                ＋ 新建空间
              </button>
            )}
          </div>
        ))}
      </div>
      <div className="ws-details">
        <h2>
          {action === 'edit' ? '空间设置' : action === 'profile' ? '新建独立身份' : '新建工作空间'}
        </h2>
        <div className="ws-row">
          <label>
            身份名称
            <input
              value={person}
              maxLength={80}
              disabled={action === 'space'}
              onChange={(e) => setPerson(e.target.value)}
            />
          </label>
          <label>
            空间名称
            <input
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：海外求职"
            />
          </label>
        </div>
        <h3>本地资料共享</h3>
        <p>仅限同一身份。不同身份之间不共享资料，岗位、简历与对话按空间隔离。</p>
        <div className="ws-row">
          {policies.map(([value, title, hint]) => (
            <button
              type="button"
              key={value}
              aria-pressed={sharing === value}
              onClick={() => setSharing(value)}
            >
              {title}
              <small>{hint}</small>
            </button>
          ))}
        </div>
        {sharing === 'selected' && action !== 'profile' && (
          <div className="ws-checks">
            {rows
              .filter(
                (row) =>
                  (action === 'space' || !session.owns(row.id)) && !privateEntries.includes(row.id),
              )
              .map((row) => (
                <label key={row.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(row.id)}
                    onChange={() => setSelected(toggle(selected, row.id))}
                  />
                  {row.title} ·{' '}
                  {row.moduleKind === 'custom'
                    ? '自定义模块'
                    : moduleDescriptor(row.moduleKind, null).label}
                </label>
              ))}
            <label>
              <input
                type="checkbox"
                checked={future}
                onChange={(e) => setFuture(e.target.checked)}
              />
              包含所选模块的全部条目及后续新增
            </label>
          </div>
        )}
        {action === 'edit' && (
          <details>
            <summary>私密条目 · 不共享，不供模型检索</summary>
            <div className="ws-checks">
              {rows
                .filter((row) => session.owns(row.id))
                .map((row) => (
                  <label key={row.id}>
                    <input
                      type="checkbox"
                      checked={privateEntries.includes(row.id)}
                      onChange={() => setPrivate(toggle(privateEntries, row.id))}
                    />
                    {row.title}
                  </label>
                ))}
            </div>
          </details>
        )}
        <label>
          <input type="checkbox" checked={allow} onChange={(e) => setAllow(e.target.checked)} />{' '}
          允许助手按需检索当前空间非私密信息
        </label>
        <p>发送消息时，相关对话、选中的岗位和简历内容会传给配置的模型。原始文件不会自动发送。</p>
        {action !== 'space' && (
          <label>
            身份通用偏好
            <textarea
              rows={2}
              maxLength={2000}
              placeholder="例如：避免夸张措辞"
              value={general}
              onChange={(e) => setGeneral(e.target.value)}
            />
          </label>
        )}
        <label>
          当前空间偏好
          <textarea
            rows={2}
            maxLength={2000}
            placeholder="例如：优先呈现工程能力"
            value={preferences}
            onChange={(e) => setPreferences(e.target.value)}
          />
        </label>
        {action === 'edit' && (
          <details>
            <summary>管理分层记忆 · {rules.length} 条局部偏好</summary>
            <label>
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
              />{' '}
              在助手对话中使用已保存的偏好
            </label>
            <p>
              选定岗位、编辑目标或打开已有对话后，可在这里添加对应规则。清空文字即可移除，系统不会从行为中自动学习。
            </p>
            {contexts.map(
              ({ scope, id, label }) =>
                id && (
                  <label key={scope}>
                    {label}
                    <textarea
                      rows={2}
                      maxLength={800}
                      disabled={!remember}
                      value={rules.find((r) => r.scope === scope && r.id === id)?.text ?? ''}
                      onChange={(e) => {
                        const remaining = rules.filter((r) => r.scope !== scope || r.id !== id)
                        setRules(
                          e.target.value
                            ? [...remaining, { scope, id, text: e.target.value }]
                            : remaining,
                        )
                      }}
                    />
                  </label>
                ),
            )}
            {rules
              .filter((r) => !contexts.some((c) => c.scope === r.scope && c.id === r.id))
              .map((r) => (
                <article key={`${r.scope}:${r.id}`}>
                  <small>
                    {{ job: '其他岗位', resume: '其他简历', conversation: '其他对话' }[r.scope]}
                  </small>
                  {r.text}
                  <button
                    type="button"
                    onClick={() => setRules(rules.filter((item) => item !== r))}
                  >
                    移除偏好
                  </button>
                </article>
              ))}
          </details>
        )}
        {running && <p role="status">请等待当前任务结束后再切换。</p>}
        {error && <p role="alert">{error}</p>}
        <button type="button" className="ws-primary" disabled={running || saving} onClick={submit}>
          {action === 'edit' ? '保存设置' : '创建并切换'}
        </button>
      </div>
    </div>
  )
}
