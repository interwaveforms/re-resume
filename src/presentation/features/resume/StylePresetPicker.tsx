/**
 * @file StylePresetPicker
 * @description Manages named layout presets for a single workspace. Applying a
 * preset targets the displayed resume revision and refreshes only that view;
 * saving the style never saves the resume content or creates a revision.
 */

import { useEffect, useState } from 'react'
import type { WorkspaceSession } from '../../../application/workspace/directory'
import type { Resume } from '../../../domain/resume/Resume'
import { getTemplate } from '../../../domain/resume/Template'
import { useServices } from '../../app/ApplicationServicesProvider'
import { Button } from '../../app/components/Button'
import { Dialog } from '../../app/components/Dialog'
import { SelectField } from '../../app/components/SelectField'
import { TextField } from '../../app/components/TextField'
import { describeError } from '../../app/errorMessages'
import { showToast } from '../../app/stores/toastStore'
import { useResumeStore } from './resumeStore'
import {
  createStylePreset,
  loadStylePresets,
  PRESET_NAME_LIMIT,
  saveStylePresets,
  type PresetCollection,
  type StylePreset,
} from './stylePresets'

interface Props {
  readonly session: WorkspaceSession
  readonly resume: Resume
  readonly pending: boolean
}

export function StylePresetPicker({ session, resume, pending }: Props) {
  const services = useServices()
  const [collection, setCollection] = useState<PresetCollection | null>(null)
  const [selected, setSelected] = useState('')
  const [name, setName] = useState('')
  const [dialog, setDialog] = useState<'save' | 'remove' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const item = collection?.items.find((entry) => entry.name === selected) ?? collection?.items[0]

  useEffect(() => {
    let live = true
    void loadStylePresets(session).then((loaded) => {
      if (live) setCollection(loaded)
    }).catch(() => {
      if (live) setError('未能读取此空间的样式预设，请重新加载。')
    })
    return () => { live = false }
  }, [session, refresh])

  const close = (): void => {
    setDialog(null)
    setError('')
    setName('')
  }

  const persist = async (): Promise<void> => {
    if (busy || pending || !collection || !dialog) return
    let items: readonly StylePreset[]
    if (dialog === 'save') {
      try {
        const preset = createStylePreset(collection, name, resume.document)
        items = [preset, ...collection.items]
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : '无法保存该样式。')
        return
      }
    } else {
      items = collection.items.filter((entry) => entry !== item)
    }
    setBusy(true)
    try {
      const saved = await saveStylePresets(session, collection, items)
      setCollection(saved)
      setSelected(saved.items[0]?.name ?? '')
      showToast('success', dialog === 'save' ? '样式预设已保存' : '样式预设已移除')
      close()
    } catch {
      setDialog(null)
      setError('预设未保存，请重新加载当前空间的预设后再试。')
      setCollection(null)
    } finally {
      setBusy(false)
    }
  }

  const apply = async (): Promise<void> => {
    if (!item || busy || pending || resume.status === 'frozen') return
    setBusy(true)
    try {
      await services.resume.setTemplate({
        resumeId: resume.id,
        expectedRevision: resume.currentRevision,
        templateId: item.templateId,
        preset: { appearance: item.appearance, pageSetup: item.pageSetup },
      })
      const current = useResumeStore.getState()
      if (current.services?.resume !== services.resume || current.selectedId !== resume.id) return
      await current.reload(resume.id)
      showToast('success', '已应用样式预设，可撤销此操作')
    } catch (failure) {
      showToast('danger', describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="studio-stack">
      <div className="studio-section-head">
        <h3 className="studio-subtitle">我的样式</h3>
        <p className="studio-hint">在当前空间复用模板、外观和页面设置，不包含简历内容。</p>
      </div>
      {collection && item ? (
        <SelectField
          label="样式预设"
          options={collection.items.map((entry) => ({ value: entry.name, label: entry.name }))}
          value={item.name}
          disabled={busy}
          hint={`${getTemplate(item.templateId)?.name} · ${item.pageSetup.paper} · ${item.pageSetup.columns} 栏 · 字号 ${Math.round(item.appearance.fontScale * 100)}%`}
          onChange={(event) => setSelected(event.target.value)}
        />
      ) : null}
      {error && !dialog ? <p role="alert">{error}</p> : null}
      <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
        {item ? (
          <Button size="small" variant="primary" disabled={busy || pending || resume.status === 'frozen'} onClick={() => { void apply() }}>
            应用样式
          </Button>
        ) : null}
        <Button size="small" variant="secondary" disabled={busy || pending || !collection} onClick={() => setDialog('save')}>
          保存当前样式
        </Button>
        {item ? (
          <Button size="small" variant="ghost" disabled={busy} onClick={() => setDialog('remove')}>
            移除预设
          </Button>
        ) : null}
        {!collection && !dialog ? (
          <Button size="small" variant="ghost" onClick={() => {
            setError('')
            setRefresh((value) => value + 1)
          }}>重新加载预设</Button>
        ) : null}
      </div>
      <Dialog
        open={dialog !== null}
        title={dialog === 'save' ? '保存样式预设' : '移除样式预设？'}
        description={dialog === 'remove' ? `移除「${item?.name ?? selected}」不会影响已应用此样式的简历。` : undefined}
        confirmLabel={dialog === 'save' ? '保存预设' : '移除'}
        destructive={dialog === 'remove'}
        busy={busy}
        onClose={close}
        onConfirm={() => { void persist() }}
      >
        {dialog === 'save' ? (
          <TextField
            label="预设名称"
            value={name}
            maxLength={PRESET_NAME_LIMIT}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) void persist()
            }}
          />
        ) : null}
        {error ? <p role="alert">{error}</p> : null}
      </Dialog>
    </div>
  )
}
