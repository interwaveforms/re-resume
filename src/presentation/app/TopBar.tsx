/**
 * @file TopBar
 * @description Names the active session and exposes command search and layout
 * actions. Only stored sessions can be renamed or removed. Layout changes go
 * through the shell so dismissing the editor can respect unsaved changes.
 */

import { useEffect, useRef, useState } from 'react'
import { useConversationStore } from '../features/conversation/stores/conversationStore'
import { useRunStore } from '../features/conversation/stores/runStore'
import { FeatureIcon } from '../features/conversation/icons'
import { formatRelativeTime } from '../features/conversation/time'
import { Dialog } from './components/Dialog'
import { Icon } from './components/Icon'
import { IconButton } from './components/IconButton'
import { primaryModifierLabel } from './components/Kbd'
import { Tooltip } from './components/Tooltip'
import { useShellStore } from './stores/shellStore'

export interface TopBarProps {
  readonly collapsed: boolean
  readonly focused?: boolean
  readonly onCommands?: () => void
  readonly onToggleFocus?: () => void
  readonly onTogglePanel?: (panel: 'info' | 'resume') => void
}

export function TopBar({ collapsed, focused, onCommands, onToggleFocus, onTogglePanel }: TopBarProps) {
  const rightPanel = useShellStore((state) => state.rightPanel)
  const togglePanel = useShellStore((state) => state.togglePanel)
  const conversations = useConversationStore((state) => state.conversations)
  const activeId = useConversationStore((state) => state.activeId)
  const renameConversation = useConversationStore((state) => state.renameConversation)
  const removeConversation = useConversationStore((state) => state.removeConversation)
  const runStatus = useRunStore((state) => state.status)
  const [editing, setEditing] = useState(false)
  const [draftTitle, setDraftTitle] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const titleInput = useRef<HTMLInputElement>(null)
  const conversation = conversations.find((entry) => entry.id === activeId)
  const title = conversation?.title ?? '新对话'

  useEffect(() => {
    if (!editing) return
    titleInput.current?.focus()
    titleInput.current?.select()
  }, [editing])

  const commitRename = (): void => {
    if (!editing) return
    setEditing(false)
    const next = draftTitle.trim()
    if (!conversation || next === '' || next === conversation.title) return
    void renameConversation(conversation.id, next)
  }

  return (
    <header className="topbar">
      <div className="topbar-leading">
        <span className="topbar-path">{collapsed ? 'ReResume' : '工作台'}</span>
        <FeatureIcon name="chevron-right" size={13} />
        {focused ? (
          <h1 className="topbar-title">专注编辑</h1>
        ) : editing ? (
          <input
            ref={titleInput}
            className="topbar-title-input"
            aria-label="会话标题"
            value={draftTitle}
            maxLength={60}
            onChange={(event) => setDraftTitle(event.target.value)}
            onBlur={commitRename}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Enter') {
                event.preventDefault()
                commitRename()
              } else if (event.key === 'Escape') {
                event.preventDefault()
                setEditing(false)
              }
            }}
          />
        ) : (
          <h1 className="topbar-title">
            {!conversation ? title : (
              <button
                type="button"
                className="topbar-title-button"
                title="点击重命名会话"
                onClick={() => {
                  setDraftTitle(title)
                  setEditing(true)
                }}
              >
                {title}
              </button>
            )}
          </h1>
        )}
        {runStatus !== 'idle' ? (
          <span className="topbar-note">{runStatus === 'cancelling' ? '正在停止' : '正在生成'}</span>
        ) : conversation && !focused ? (
          <span className="topbar-note">{formatRelativeTime(conversation.updatedAt)}</span>
        ) : null}
        {!conversation || focused ? null : (
          <Tooltip label={runStatus === 'idle' ? '删除对话' : '停止生成后才能删除'} placement="bottom">
            <button
              type="button"
              className="topbar-delete"
              aria-label="删除当前对话"
              disabled={runStatus !== 'idle'}
              onClick={() => setConfirmingDelete(true)}
            >
              <FeatureIcon name="trash" size={15} />
            </button>
          </Tooltip>
        )}
      </div>
      <div className="topbar-actions">
        {onCommands ? (
          <button
            type="button"
            className="topbar-search"
            aria-label={`打开命令面板 ${primaryModifierLabel()} Shift P`}
            aria-haspopup="dialog"
            aria-keyshortcuts="Control+Shift+P Meta+Shift+P"
            onClick={onCommands}
          >
            <Icon name="search" />
            命令面板
            <kbd>{primaryModifierLabel()} Shift P</kbd>
          </button>
        ) : null}
        <span className="topbar-divider" aria-hidden="true" />
        {(['info', 'resume'] as const).map((panel) => {
          const visible = rightPanel === panel || rightPanel === 'both'
          return (
            <IconButton
              key={panel}
              icon={panel === 'info' ? 'id-card' : 'pen'}
              label={panel === 'info' ? '简历信息面板' : '简历创作面板'}
              pressed={visible}
              aria-controls="panel-dock"
              aria-expanded={visible}
              onClick={() => (onTogglePanel ?? togglePanel)(panel)}
            />
          )
        })}
        {onToggleFocus ? (
          <button
            type="button"
            className="topbar-focus"
            aria-pressed={focused}
            onClick={onToggleFocus}
          >
            <Icon name={focused ? 'restore' : 'expand'} />
            {focused ? '退出专注' : '专注编辑'}
          </button>
        ) : null}
      </div>
      <Dialog
        open={confirmingDelete}
        title="删除这段对话？"
        description="对话与其中的消息会从本机删除，无法恢复。"
        confirmLabel="删除"
        destructive
        onClose={() => setConfirmingDelete(false)}
        onConfirm={() => {
          setConfirmingDelete(false)
          if (conversation) void removeConversation(conversation.id)
        }}
      >
        <p className="dialog-note">{conversation?.title}</p>
      </Dialog>
    </header>
  )
}
