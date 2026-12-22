/**
 * @file EditionHistoryAction
 * @description The workspace history remains reachable even without a current
 * resume. Metadata loads on open, text on demand and bytes only on retrieval;
 * restoring in place requires confirmation and records a reversible revision.
 */

import { useEffect, useState } from 'react'
import type { EditionHistory } from '../../../application/resume/editionHistory'
import type { Resume } from '../../../domain/resume/Resume'
import type { EditionSnapshot, EditionSummary } from '../../../domain/resume/ports/EditionStore'
import { useServices } from '../../app/ApplicationServicesProvider'
import { Button } from '../../app/components/Button'
import { Dialog } from '../../app/components/Dialog'
import { TextField } from '../../app/components/TextField'
import { describeError } from '../../app/errorMessages'
import { showToast } from '../../app/stores/toastStore'
import { useResumeStore } from './resumeStore'
import { targetJobText } from './resumeFormat'
import './editionHistory.css'

interface HistoryProps {
  readonly resume?: Resume
  readonly busy?: boolean
}

export function EditionHistoryAction({ resume, busy }: HistoryProps) {
  const { resume: service } = useServices()
  const [open, setOpen] = useState<'save' | 'history' | null>(null)
  if (!service.history) return null
  return (
    <>
      {resume && (
        <Button size="small" variant="secondary" disabled={busy} onClick={() => setOpen('save')}>
          保存版本
        </Button>
      )}
      <Button size="small" variant="ghost" disabled={busy} onClick={() => setOpen('history')}>
        版本历史
      </Button>
      {open && <HistoryDialog history={service.history} resume={resume} save={open === 'save'} onClose={() => setOpen(null)} />}
    </>
  )
}

function HistoryDialog({ resume, history, onClose, save }: HistoryProps & {
  readonly save: boolean
  readonly history: EditionHistory
  readonly onClose: () => void
}) {
  const services = useServices()
  const [label, setLabel] = useState('')
  const [all, setAll] = useState(!resume)
  const [entries, setEntries] = useState<readonly EditionSummary[] | null>(null)
  const [preview, setPreview] = useState<{ id: string; snapshot: EditionSnapshot } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [selected, setSelected] = useState<EditionSummary | null>(null)
  const resumeId = all ? undefined : resume?.id
  useEffect(() => {
    if (save) return
    let active = true
    void history.list(resumeId).then((items) => {
      if (active) setEntries(items)
    }, (cause: unknown) => {
      if (active) setError(describeError(cause).message)
    })
    return () => { active = false }
  }, [history, resumeId, refresh, save])

  async function restoreRevision(entry: EditionSummary) {
    if (!resume) return
    await history.restoreRevision(entry.id, resume.id, resume.currentRevision)
    onClose()
    const store = useResumeStore.getState()
    if (store.services?.resume === services.resume) await store.reload(resume.id)
    showToast('success', '已恢复为当前草稿的新修订，可撤销')
  }

  function refreshEntries() {
    setEntries(null)
    setError('')
    setRefresh((value) => value + 1)
  }

  async function run(work: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (cause) {
      setError(describeError(cause).message)
    } finally {
      setBusy(false)
    }
  }

  async function saveVersion() {
    if (!resume) return
    await history.saveVersion(resume.id, label)
    onClose()
    showToast('success', '已保存独立版本')
  }

  async function restore(id: string) {
    const draft = await history.restoreDraft(id)
    onClose()
    const store = useResumeStore.getState()
    if (store.services?.resume === services.resume) await store.select(draft.resumeId)
    showToast('success', '已恢复为新草稿，原版本未更改')
  }

  async function retrieve(id: string) {
    const path = await services.export.retrieveOriginal?.(id)
    if (path) showToast('success', `已保存原件：${path}`)
  }

  if (save && resume) return (
    <Dialog open title="保存版本" busy={busy} onClose={onClose}
      description={resume.status === 'frozen' ? '保存一份独立的定稿快照。' : '保存当前已确认的内容与排版，不锁定草稿，也不占用撤销记录。'}
      confirmLabel="保存当前版本" onConfirm={() => void run(saveVersion)}>
      <TextField label="版本名称" placeholder={resume.title} value={label} maxLength={80} autoFocus
        disabled={busy} onChange={(event) => setLabel(event.target.value)} error={error || null} />
    </Dialog>
  )
  if (selected) return (
    <Dialog open title="恢复到当前草稿" busy={busy} onClose={() => { setSelected(null); setError('') }}
      description={`将「${selected.label}」的内容和排版应用到当前草稿，保留名称与目标岗位。这会创建一条可撤销的新修订。`}
      confirmLabel="确认恢复" onConfirm={() => void run(() => restoreRevision(selected))}>
      {error && <p role="alert" className="studio-export-error">{error}</p>}
    </Dialog>
  )
  return (
    <Dialog open title="版本历史" busy={busy} onClose={onClose}
      description="版本独立于撤销记录。投递标记仅在本地记录，不会发送文件。"
      confirmLabel="完成" cancelLabel="返回" onConfirm={onClose}>
      <div className="edition-actions">
        <strong>{all ? '全部简历' : '本份简历'}</strong>
        {resume && <Button size="small" variant="ghost" disabled={busy} onClick={() => {
          setAll(!all)
          setPreview(null)
          refreshEntries()
        }}>{all ? '只看当前简历' : '查看全部简历'}</Button>}
        {services.appInfo.runtime === 'browser' && <span>预览记录仅本次会话有效</span>}
      </div>
      {error && <p role="alert" className="studio-export-error">{error}
        <Button variant="ghost" size="small" disabled={busy} onClick={refreshEntries}>刷新记录</Button>
      </p>}
      {entries === null && !error && <p role="status">正在读取版本…</p>}
      {entries?.length === 0 && <p className="studio-hint">暂无版本。保存版本、定稿或成功导出后，记录会显示在这里。</p>}
      <ol className="edition-history" aria-label="保存与导出记录">
        {entries?.map((entry) => (
          <li key={entry.id}>
            <strong>{entry.kind === 'version' ? '版本' : entry.kind.toUpperCase()} · {entry.label}</strong>
            <span>{all && `${entry.title} · `}{new Date(entry.createdAt).toLocaleString('zh-CN')}</span>
            {entry.deliveredAt && <span>已投递 · {new Date(entry.deliveredAt).toLocaleString('zh-CN')}</span>}
            <div className="edition-actions">
              <Button size="small" variant="ghost" disabled={busy} aria-expanded={preview?.id === entry.id}
                onClick={() => void run(async () => {
                  setPreview(preview?.id === entry.id ? null : { id: entry.id, snapshot: await history.read(entry.id) })
                })}>{preview?.id === entry.id ? '收起' : '查看内容'}</Button>
              {resume?.status === 'draft' && entry.resumeId === resume.id && (
                <Button size="small" variant="secondary" disabled={busy} onClick={() => {
                  setError('')
                  setSelected(entry)
                }}>恢复到当前草稿</Button>
              )}
              <Button size="small" variant="secondary" disabled={busy} onClick={() => void run(() => restore(entry.id))}>
                恢复为新草稿
              </Button>
              {entry.kind !== 'version' && (
                <>
                  {services.export.retrieveOriginal && <Button size="small" variant="secondary" disabled={busy}
                    onClick={() => void run(() => retrieve(entry.id))}>保存原件</Button>}
                  <Button size="small" variant="ghost" disabled={busy} onClick={() => void run(async () => {
                    await history.setDelivered(entry.id, !entry.deliveredAt)
                    refreshEntries()
                  })}>{entry.deliveredAt ? '取消投递标记' : '标记已投递'}</Button>
                </>
              )}
            </div>
            {preview?.id === entry.id && (
              <div className="edition-text">
                <strong>{preview.snapshot.frozen ? '定稿' : '草稿'} · {targetJobText(preview.snapshot)}</strong>
                {preview.snapshot.materialized.blocks.map((block) => (
                  <p key={block.id}>{block.role === 'image' ? '【图片】' : block.paragraphs.map((part) => part.text).join('\n')}</p>
                ))}
              </div>
            )}
          </li>
        ))}
      </ol>
    </Dialog>
  )
}
