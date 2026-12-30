/**
 * @file EmptyConversation
 * @description The welcome region of a session that has no messages yet: what
 * the assistant is for, three things to do next, and the setup warning when no
 * model service is configured.
 *
 * Constraints:
 * - Every quick action does what it says. The job-description action opens a
 *   dialog for pasted text or screenshots and sends what the user provides as
 *   the first user turn. The other actions open the information or editing
 *   panel. Importing the sample library is a separate explicit action.
 * - The screenshot path is for a model that reads images: the model picker's
 *   answer is read before sending, and the confirmation is blocked with the
 *   reason instead of letting a turn start that must fail.
 */

import { useEffect, useRef, useState } from 'react'
import { useApplicationRebuild, useServices } from '../../app/ApplicationServicesProvider'
import { Button } from '../../app/components/Button'
import { Dialog } from '../../app/components/Dialog'
import { Icon } from '../../app/components/Icon'
import { isConfiguredProvider } from '../../app/providerStatus'
import { requestInfoPanelClose } from '../info/panelBridge'
import { TextAreaField } from '../../app/components/TextAreaField'
import { messageOf } from '../../app/settings/settingsErrors'
import { useSettingsStore } from '../../app/stores/settingsStore'
import { useShellStore } from '../../app/stores/shellStore'
import { showToast } from '../../app/stores/toastStore'
import {
  MAX_ATTACHMENT_BYTE_SIZE,
  MAX_MESSAGE_ATTACHMENT_BYTE_SIZE,
  MAX_MESSAGE_ATTACHMENT_COUNT,
} from '../../../domain/conversation/Attachment'
import { formatAttachmentSize } from './attachments/attachmentFormat'
import { AttachmentFileChip } from './attachments/AttachmentFileChip'
import { IMAGE_INPUT_ACCEPT, useImageIntake } from './attachments/useImageIntake'
import type { FeatureIconName } from './icons'
import { FeatureIcon } from './icons'
import { useProviderStore } from './stores/providerStore'
import { useConversationStore } from './stores/conversationStore'

interface QuickAction {
  readonly icon: FeatureIconName
  readonly title: string
  readonly description: string
  readonly onClick: () => void
}

/** The instruction a screenshot-only turn carries; the assistant reads the image. */
const JOB_SCREENSHOT_INSTRUCTION = '帮我针对这个岗位做简历'

interface PlannedFiles {
  readonly files: readonly File[]
  readonly error: string | null
}

/**
 * Applies the message attachment limits to a file selection before the dialog
 * stores anything, so the reader is told about a refused file while it is still
 * their choice. A duplicate file is skipped rather than counted twice.
 */
function planJobScreenshotFiles(
  current: readonly File[],
  incoming: readonly File[],
): PlannedFiles {
  const files = [...current]
  let total = files.reduce((sum, file) => sum + file.size, 0)
  let error: string | null = null
  for (const file of incoming) {
    if (files.some((known) => known.name === file.name && known.size === file.size)) continue
    if (files.length >= MAX_MESSAGE_ATTACHMENT_COUNT) {
      error = `一条消息最多携带 ${String(MAX_MESSAGE_ATTACHMENT_COUNT)} 张图片。`
      break
    }
    if (file.size > MAX_ATTACHMENT_BYTE_SIZE) {
      error = `单张图片不能超过 ${formatAttachmentSize(MAX_ATTACHMENT_BYTE_SIZE)}。`
      continue
    }
    if (total + file.size > MAX_MESSAGE_ATTACHMENT_BYTE_SIZE) {
      error = `一条消息的图片总大小不能超过 ${formatAttachmentSize(MAX_MESSAGE_ATTACHMENT_BYTE_SIZE)}。`
      break
    }
    files.push(file)
    total += file.size
  }
  return { files, error }
}

export function EmptyConversation() {
  const sendMessage = useConversationStore((state) => state.sendMessage)
  const sendWithFiles = useConversationStore((state) => state.sendWithFiles)
  const attachmentError = useConversationStore((state) => state.attachmentError)
  const attachmentIngesting = useConversationStore((state) => state.attachmentIngesting)
  const clearAttachmentError = useConversationStore((state) => state.clearAttachmentError)
  const providerStatus = useProviderStore((state) => state.status)
  const providers = useProviderStore((state) => state.providers)
  const activeProviderId = useProviderStore((state) => state.activeProviderId)
  const setRightPanel = useShellStore((state) => state.setRightPanel)
  const openSettings = useShellStore((state) => state.openSettings)
  const [pasting, setPasting] = useState(false)
  const [jobPosting, setJobPosting] = useState('')
  const [files, setFiles] = useState<readonly File[]>([])
  const [fileError, setFileError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const services = useServices()
  const rebuild = useApplicationRebuild()
  const sampleDataSeeded = useSettingsStore((state) => state.settings.sampleDataSeeded)
  const [seeding, setSeeding] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const postingFields = useRef<HTMLDivElement>(null)
  const [postingRequired, setPostingRequired] = useState(false)
  const welcome = useRef<HTMLDivElement>(null)
  const [stacked, setStacked] = useState(false)

  useEffect(() => {
    if (pasting) postingFields.current?.querySelector('textarea')?.focus()
  }, [pasting])

  // The dock can leave a narrow column even on a wide desktop. Switch all
  // three actions to rows together, rather than orphaning the last one.
  useEffect(() => {
    const element = welcome.current
    if (!element || typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setStacked(entry.contentRect.width < 596)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const activeProvider =
    providers.find((entry) => entry.config.id === activeProviderId) ?? null
  const modelRefusesImages = activeProvider !== null && !activeProvider.supportsImages
  const missingModel = providerStatus === 'ready' && !isConfiguredProvider(activeProvider)

  const addFiles = (incoming: readonly File[]): void => {
    const planned = planJobScreenshotFiles(files, incoming)
    setFileError(planned.error)
    setFiles(planned.files)
  }

  const imageIntake = useImageIntake(addFiles, sending, fileInputRef)

  const closeDialog = (): void => {
    if (sending) return
    setPasting(false)
    setFiles([])
    setFileError(null)
    clearAttachmentError()
  }

  const seed = async (): Promise<void> => {
    if (seeding) return
    setSeeding(true)
    try {
      await services.seed.seedSampleData()
      showToast('success', '示例数据已导入，正在重新加载本地数据')
      rebuild()
    } catch (failure) {
      showToast('danger', messageOf(failure))
    } finally {
      setSeeding(false)
    }
  }

  const confirmJobDescription = async (): Promise<void> => {
    const text = jobPosting.trim()
    if (text === '' && files.length === 0) {
      setPostingRequired(true)
      postingFields.current?.querySelector('textarea')?.focus()
      return
    }
    if (files.length > 0 && modelRefusesImages) return
    setSending(true)
    try {
      if (files.length === 0) {
        setPasting(false)
        setJobPosting('')
        await sendMessage(text, [])
        return
      }
      const sent = await sendWithFiles(text === '' ? JOB_SCREENSHOT_INSTRUCTION : text, files)
      if (!sent) return
      setPasting(false)
      setJobPosting('')
      setFiles([])
      setFileError(null)
      clearAttachmentError()
    } finally {
      setSending(false)
    }
  }

  const quickActions: readonly QuickAction[] = [
    {
      icon: 'clipboard',
      title: '粘贴岗位描述',
      description: '用文字或截图说明岗位要求',
      onClick: () => {
        clearAttachmentError()
        setPostingRequired(false)
        setPasting(true)
      },
    },
    {
      icon: 'pencil',
      title: '完善我的信息',
      description: '整理教育、工作和项目经历',
      onClick: () => setRightPanel('info'),
    },
    {
      icon: 'quote',
      title: '打开简历创作',
      description: '组合内容、排版并导出',
      onClick: () => requestInfoPanelClose(() => setRightPanel('resume')),
    },
  ]

  const busy = sending || attachmentIngesting > 0
  const errorText = fileError ?? attachmentError?.message ?? null

  return (
    <div className="conversation-empty">
      <div className="welcome" ref={welcome} data-stacked={stacked || undefined}>
        <div className="welcome-intro">
          <svg className="welcome-pages" viewBox="0 0 112 96" fill="none" strokeLinecap="round" aria-hidden="true">
            <g className="welcome-back-page">
              <g transform="rotate(-14 44 52)">
                <rect x="15" y="15" width="55" height="72" rx="6" fill="var(--accent-fill)" />
                <path d="M24 26h26M24 32h18M24 47h26M24 53h26M24 59h26M24 65h22" stroke="var(--text-on-accent)" strokeWidth="2.5" opacity=".72" />
              </g>
            </g>
            <g transform="rotate(6 59 45)">
              <path d="M36 6h37l14 14v56a6 6 0 0 1-6 6H36a6 6 0 0 1-6-6V12a6 6 0 0 1 6-6Z" fill="var(--surface-raised)" stroke="var(--border-default)" strokeWidth="1.5" />
              <path d="M73 6v9a5 5 0 0 0 5 5h9" fill="var(--surface-sunken)" stroke="var(--border-default)" />
              <circle cx="46" cy="24" r="8" fill="var(--accent-ring)" />
              <circle cx="46" cy="22" r="3" fill="var(--accent-text)" />
              <path d="M41 29a5.5 5.5 0 0 1 10 0" fill="var(--accent-text)" />
              <path d="M59 23h14M39 40h16M39 60h11" stroke="var(--accent-text)" strokeWidth="3.5" />
              <path d="M59 29h9M39 47h36M39 52h26M39 67h30M39 72h16" stroke="var(--border-strong)" strokeWidth="2" />
            </g>
            <g className="welcome-pencil">
              <path d="m69 71 2-11 25-29q3-3 7 0l2 2q3 3 0 6L80 68Z" fill="var(--text-primary)" stroke="var(--surface-raised)" strokeWidth="2" strokeLinejoin="round" />
              <path d="m72 63 5 4-6 2ZM93 36l8 7" stroke="var(--surface-raised)" fill="var(--surface-raised)" strokeWidth="1.5" />
            </g>
          </svg>
          <div>
            <h2 className="welcome-title">从一段对话开始</h2>
            <p className="welcome-lead">告诉助手你想投的岗位，一起挑选经历、改写简历。</p>
          </div>
        </div>
        <div className="quick-actions">
          {quickActions.map((action) => (
            <button
              type="button"
              className="quick-action"
              key={action.title}
              onClick={action.onClick}
            >
              <span className="quick-action-icon" aria-hidden="true">
                <FeatureIcon name={action.icon} size={18} />
              </span>
              <span className="quick-action-arrow" aria-hidden="true">
                <FeatureIcon name="chevron-right" size={15} />
              </span>
              <span className="quick-action-copy">
                <span className="quick-action-title">{action.title}</span>
                <span className="quick-action-description">{action.description}</span>
              </span>
            </button>
          ))}
        </div>
        {missingModel ? (
          <div className="welcome-provider">
            <Icon name="plug" size={18} />
            <div>
              <p>还没有可用的模型服务</p>
              <span>连接模型后即可对话，也可以先手动编辑。</span>
            </div>
            <Button size="small" variant="secondary" onClick={() => openSettings('model')}>
              去配置
            </Button>
          </div>
        ) : null}
        <div className="welcome-footnote">
          <span>对话保存在本机，发送的内容会交给所选模型处理。</span>
          {!sampleDataSeeded ? (
            <button type="button" disabled={seeding} onClick={() => { void seed() }}>
              {seeding ? '正在导入…' : '导入示例数据'}
            </button>
          ) : null}
        </div>
      </div>

      <Dialog
        open={pasting}
        title="粘贴岗位描述"
        description="粘贴招聘页面的文字，或上传岗位截图。发送后助手会据此理解岗位。"
        confirmLabel="发送给助手"
        busy={busy}
        onClose={closeDialog}
        onConfirm={() => {
          void confirmJobDescription()
        }}
      >
        <div
          ref={postingFields}
          className="job-posting-fields"
          data-dragging={imageIntake.dragging || undefined}
          onPaste={imageIntake.onPaste}
          onDragEnter={imageIntake.onDragEnter}
          onDragOver={imageIntake.onDragOver}
          onDragLeave={imageIntake.onDragLeave}
          onDrop={imageIntake.onDrop}
        >
          <TextAreaField
            label="岗位描述"
            error={postingRequired && jobPosting.trim() === '' && files.length === 0
              ? '请填写岗位描述或上传岗位截图。'
              : null}
            rows={files.length > 0 ? 4 : 8}
            value={jobPosting}
            placeholder="例如：负责前端页面开发，熟悉 React 与 TypeScript……也可以只上传截图。"
            onChange={(event) => setJobPosting(event.target.value)}
          />
          <div className="job-screenshot-row">
            <Button
              size="small"
              variant="secondary"
              icon="plus"
              disabled={busy}
              onClick={imageIntake.openPicker}
            >
              上传岗位截图
            </Button>
            <span className="job-screenshot-hint">
              也可以直接粘贴或拖入图片。支持 JPG、PNG、WebP、GIF，单张不超过 5 MB。
            </span>
            <input
              ref={fileInputRef}
              className="visually-hidden"
              type="file"
              accept={IMAGE_INPUT_ACCEPT}
              multiple
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                const picked = [...(event.target.files ?? [])]
                event.target.value = ''
                if (picked.length > 0) addFiles(picked)
              }}
            />
          </div>
          {files.length === 0 ? null : (
            <ul className="composer-attachments job-screenshot-files" aria-label="岗位截图">
              {files.map((file, index) => (
                <AttachmentFileChip
                  key={`${file.name}:${String(file.size)}:${String(index)}`}
                  file={file}
                  index={index}
                  onRemove={() => {
                    setFiles((current) => current.filter((_, at) => at !== index))
                  }}
                />
              ))}
            </ul>
          )}
          {modelRefusesImages && files.length > 0 ? (
            <p className="job-screenshot-warning" role="status">
              当前模型不支持图片输入。请切换到支持图片的模型，或移除截图后粘贴文字。
            </p>
          ) : null}
          {errorText === null ? null : (
            <p className="composer-attachment-error" role="alert">
              {errorText}
            </p>
          )}
          {busy ? <p className="job-screenshot-hint">正在添加图片…</p> : null}
        </div>
      </Dialog>
    </div>
  )
}
